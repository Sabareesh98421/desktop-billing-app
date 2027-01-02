use std::collections::HashSet;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};
use sqlx::sqlite::SqliteRow;
use sqlx::{Column, Row, TypeInfo, ValueRef};

use crate::db::DbPool;
use crate::error::{AppError, AppResult};

pub const MAX_AGENT_SQL_LEN: usize = 2000;
pub const MAX_AGENT_SQL_ROWS: usize = 100;

const ALLOWED_TABLES: [&str; 6] = [
    "products", "invoices", "invoice_lines", "parties", "stock_movements", "ledger_entries",
];
const FORBIDDEN_TABLES: [&str; 9] = [
    "users", "auth_sessions", "otp_challenges", "app_settings", "sync_queue",
    "sqlite_master", "sqlite_schema", "sqlite_temp_master", "sqlite_temp_schema",
];
const FORBIDDEN_KEYWORDS: [&str; 17] = [
    "insert", "update", "delete", "drop", "alter", "create", "replace",
    "pragma", "attach", "detach", "vacuum", "reindex", "load_extension", "truncate", "recursive",
    "randomblob", "zeroblob",
];
const RESTRICTED_COST_COLUMNS: [&str; 2] = ["cost_price_minor", "unit_cost_minor"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSqlResult {
    pub sql: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    pub row_count: usize,
    pub truncated: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Tok { Word(String), Dot, Comma, LParen, RParen, Star }

fn invalid(msg: impl Into<String>) -> AppError { AppError::Validation(msg.into()) }

fn strip_literals_and_check_comments(sql: &str) -> AppResult<String> {
    let chars: Vec<char> = sql.chars().collect();
    let mut out = String::with_capacity(sql.len());
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '\0' { return Err(invalid("SQL contains invalid null byte.")); }
        if ch == '\'' {
            out.push(' ');
            i += 1;
            let mut closed = false;
            while i < chars.len() {
                if chars[i] == '\'' {
                    if chars.get(i + 1) == Some(&'\'') { i += 2; continue; }
                    closed = true;
                    i += 1;
                    break;
                }
                i += 1;
            }
            if !closed { return Err(invalid("SQL has an unclosed string literal.")); }
            continue;
        }
        if ch == ';' { return Err(invalid("Multiple SQL statements are not allowed.")); }
        let next = chars.get(i + 1).copied();
        if (ch == '-' && next == Some('-')) || (ch == '/' && next == Some('*')) || (ch == '*' && next == Some('/')) {
            return Err(invalid("SQL comments are not allowed."));
        }
        out.push(ch);
        i += 1;
    }
    Ok(out)
}

fn tokenize(stripped: &str) -> AppResult<Vec<Tok>> {
    let chars: Vec<char> = stripped.chars().collect();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch.is_whitespace() {
            i += 1;
        } else if ch == '"' || ch == '`' || ch == '[' {
            let close = if ch == '[' { ']' } else { ch };
            i += 1;
            let start = i;
            while i < chars.len() && chars[i] != close { i += 1; }
            if i >= chars.len() { return Err(invalid("SQL has an unclosed quoted identifier.")); }
            tokens.push(Tok::Word(chars[start..i].iter().collect::<String>().to_ascii_lowercase()));
            i += 1;
        } else if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') { i += 1; }
            tokens.push(Tok::Word(chars[start..i].iter().collect::<String>().to_ascii_lowercase()));
        } else {
            match ch {
                '.' => tokens.push(Tok::Dot),
                ',' => tokens.push(Tok::Comma),
                '(' => tokens.push(Tok::LParen),
                ')' => tokens.push(Tok::RParen),
                '*' => tokens.push(Tok::Star),
                _ => {}
            }
            i += 1;
        }
    }
    Ok(tokens)
}

fn collect_cte_names(tokens: &[Tok]) -> HashSet<String> {
    let mut ctes = HashSet::new();
    if !matches!(tokens.first(), Some(Tok::Word(w)) if w == "with") { return ctes; }
    let mut depth: usize = 0;
    for (i, tok) in tokens.iter().enumerate().skip(1) {
        match tok {
            Tok::LParen => depth += 1,
            Tok::RParen => depth = depth.saturating_sub(1),
            Tok::Word(name) if depth == 0 && name == "select" => break,
            Tok::Word(name)
                if depth == 0
                    && matches!(tokens.get(i + 1), Some(Tok::Word(a)) if a == "as")
                    && matches!(tokens.get(i + 2), Some(Tok::LParen)) =>
            {
                ctes.insert(name.clone());
            }
            _ => {}
        }
    }
    ctes
}

fn check_table_ref(tokens: &[Tok], idx: usize, ctes: &HashSet<String>) -> AppResult<()> {
    if matches!(tokens.get(idx), Some(Tok::LParen)) { return Ok(()); }
    let Some(Tok::Word(first)) = tokens.get(idx) else {
        return Err(invalid("Invalid table reference in SQL query."));
    };
    let table = if matches!(tokens.get(idx + 1), Some(Tok::Dot)) {
        if first != "main" { return Err(invalid("Cross-schema SQL references are not allowed.")); }
        match tokens.get(idx + 2) {
            Some(Tok::Word(t)) => t.as_str(),
            _ => return Err(invalid("Invalid qualified table name.")),
        }
    } else {
        first.as_str()
    };
    if !ALLOWED_TABLES.contains(&table) && !ctes.contains(table) {
        return Err(invalid(format!("Table '{table}' is not allowed in read-only agent SQL.")));
    }
    Ok(())
}

fn validate_inner_sql(raw_sql: &str, allow_cost_columns: bool) -> AppResult<String> {
    let trimmed = raw_sql.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_AGENT_SQL_LEN {
        return Err(invalid("SQL query must be between 1 and 2000 characters."));
    }
    let cleaned = trimmed.strip_suffix(';').unwrap_or(trimmed).trim();
    if cleaned.is_empty() { return Err(invalid("SQL query cannot be empty.")); }
    let tokens = tokenize(&strip_literals_and_check_comments(cleaned)?)?;
    if !matches!(tokens.first(), Some(Tok::Word(w)) if w == "select" || w == "with") {
        return Err(invalid("Only SELECT or WITH read-only queries are allowed."));
    }

    let ctes = collect_cte_names(&tokens);
    let mut from_depths: Vec<usize> = Vec::new();
    let mut depth: usize = 0;
    for (i, tok) in tokens.iter().enumerate() {
        match tok {
            Tok::LParen => depth += 1,
            Tok::RParen => {
                from_depths.retain(|&d| d < depth);
                depth = depth.saturating_sub(1);
            }
            Tok::Star if !allow_cost_columns => {
                let is_wildcard = match i.checked_sub(1).and_then(|idx| tokens.get(idx)) {
                    Some(Tok::Dot | Tok::Comma) => true,
                    Some(Tok::Word(w)) => matches!(w.as_str(), "select" | "distinct" | "all"),
                    _ => false,
                };
                if is_wildcard {
                    return Err(invalid("SELECT * is restricted for your role; specify allowed columns explicitly."));
                }
            }
            Tok::Word(w) => {
                if FORBIDDEN_KEYWORDS.contains(&w.as_str()) {
                    return Err(invalid(format!("Forbidden SQL keyword '{w}' rejected.")));
                }
                if FORBIDDEN_TABLES.contains(&w.as_str()) {
                    return Err(invalid(format!("Access to table '{w}' is forbidden.")));
                }
                if !allow_cost_columns && RESTRICTED_COST_COLUMNS.contains(&w.as_str()) {
                    return Err(invalid(format!("Column '{w}' is restricted for your role.")));
                }
                if w == "from" || w == "join" {
                    check_table_ref(&tokens, i + 1, &ctes)?;
                    if w == "from" && !from_depths.contains(&depth) { from_depths.push(depth); }
                } else if matches!(w.as_str(), "where" | "group" | "having" | "order" | "limit" | "union" | "intersect" | "except") {
                    from_depths.retain(|&d| d != depth);
                }
            }
            Tok::Comma if from_depths.contains(&depth) => check_table_ref(&tokens, i + 1, &ctes)?,
            _ => {}
        }
    }
    Ok(cleaned.to_string())
}

pub fn validate_readonly_agent_sql(raw_sql: &str, allow_cost_columns: bool) -> AppResult<String> {
    Ok(format!("SELECT * FROM ({}) LIMIT {MAX_AGENT_SQL_ROWS}", validate_inner_sql(raw_sql, allow_cost_columns)?))
}

fn decode_cell(row: &SqliteRow, idx: usize) -> Value {
    let Ok(raw) = row.try_get_raw(idx) else { return Value::Null };
    if raw.is_null() { return Value::Null; }
    match raw.type_info().name() {
        "INTEGER" | "INT" | "BIGINT" | "BOOLEAN" => row.try_get::<i64, _>(idx).map(Value::from).unwrap_or(Value::Null),
        "REAL" | "FLOAT" | "DOUBLE" | "NUMERIC" => row.try_get::<f64, _>(idx).ok().and_then(Number::from_f64).map(Value::Number).unwrap_or(Value::Null),
        "BLOB" => Value::String("[blob]".to_string()),
        _ => row.try_get::<String, _>(idx).map(Value::String).or_else(|_| row.try_get::<i64, _>(idx).map(Value::from)).unwrap_or(Value::Null),
    }
}

pub async fn execute_readonly_agent_sql(db: &DbPool, raw_sql: &str, allow_cost_columns: bool) -> AppResult<AgentSqlResult> {
    let cleaned = validate_inner_sql(raw_sql, allow_cost_columns)?;
    let ro_pool = db.connect_sqlite_readonly().await?;
    let exec_sql = format!("SELECT * FROM ({cleaned}) LIMIT {}", MAX_AGENT_SQL_ROWS + 1);
    let timed = tokio::time::timeout(
        Duration::from_secs(5),
        sqlx::query(&exec_sql).fetch_all(&ro_pool),
    )
    .await;
    ro_pool.close().await;
    let fetched = timed.map_err(|_| invalid("Query timed out."))??;

    let truncated = fetched.len() > MAX_AGENT_SQL_ROWS;
    let columns: Vec<String> = fetched.first().map(|r| r.columns().iter().map(|c| c.name().to_string()).collect()).unwrap_or_default();
    if !allow_cost_columns && columns.iter().any(|c| RESTRICTED_COST_COLUMNS.contains(&c.to_ascii_lowercase().as_str())) {
        return Err(invalid("Query returned restricted cost columns for your role."));
    }
    let rows: Vec<Vec<Value>> = fetched.iter().take(MAX_AGENT_SQL_ROWS).map(|r| (0..columns.len()).map(|i| decode_cell(r, i)).collect()).collect();
    Ok(AgentSqlResult {
        sql: format!("SELECT * FROM ({cleaned}) LIMIT {MAX_AGENT_SQL_ROWS}"),
        row_count: rows.len(),
        columns,
        rows,
        truncated,
    })
}
