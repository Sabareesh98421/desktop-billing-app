-- Sanitize legacy product units created by older app versions before strict
-- Electrical & Plumbing discipline allowlist enforcement (#64).
UPDATE products
SET unit = CASE LOWER(TRIM(unit))
    WHEN 'pc' THEN 'pcs'
    WHEN 'piece' THEN 'pcs'
    WHEN 'pieces' THEN 'pcs'
    WHEN 'unit' THEN 'pcs'
    WHEN 'units' THEN 'pcs'
    WHEN 'no' THEN 'nos'
    WHEN 'number' THEN 'nos'
    WHEN 'numbers' THEN 'nos'
    WHEN 'boxes' THEN 'box'
    WHEN 'packs' THEN 'pack'
    WHEN 'pkt' THEN 'pack'
    WHEN 'pkts' THEN 'pack'
    WHEN 'mtr' THEN 'm'
    WHEN 'meter' THEN 'm'
    WHEN 'meters' THEN 'm'
    WHEN 'metre' THEN 'm'
    WHEN 'metres' THEN 'm'
    WHEN 'feet' THEN 'ft'
    WHEN 'foot' THEN 'ft'
    WHEN 'inch' THEN 'in'
    WHEN 'inches' THEN 'in'
    WHEN 'kgs' THEN 'kg'
    WHEN 'gms' THEN 'gm'
    WHEN 'gram' THEN 'gm'
    WHEN 'grams' THEN 'gm'
    WHEN 'l' THEN 'ltr'
    WHEN 'liter' THEN 'ltr'
    WHEN 'liters' THEN 'ltr'
    WHEN 'litre' THEN 'ltr'
    WHEN 'litres' THEN 'ltr'
    WHEN 'ltrs' THEN 'ltr'
    WHEN 'ream' THEN 'reams'
    WHEN 'ctn' THEN 'carton'
    ELSE LOWER(TRIM(unit))
END;

UPDATE products
SET unit = 'pcs'
WHERE LOWER(TRIM(unit)) NOT IN (
    'pcs', 'nos', 'box', 'pack', 'set', 'pair', 'bundle', 'carton', 'bag', 'doz', 'each', 'reams',
    'm', 'ft', 'mm', 'cm', 'coil', 'roll', 'sqmm', 'sqft',
    'in', 'length', 'ltr', 'ml', 'kg', 'gm', 'tin', 'btl'
);
