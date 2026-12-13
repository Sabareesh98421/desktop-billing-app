import { AppError, isAppError } from 'you-little-brat';

export { AppError, isAppError } from 'you-little-brat';

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface BackendErrorShape {
	code?: unknown;
	message?: unknown;
	status?: unknown;
}

function isBackendErrorShape(err: unknown): err is BackendErrorShape {
	return typeof err === 'object' && err !== null && ('code' in err || 'message' in err);
}

/**
 * Normalizes any thrown value (including structured Rust/Tauri `{ code, message }` errors)
 * into a `you-little-brat` AppError.
 */
export function toAppError(
	err: unknown,
	fallbackMessage = 'Unexpected application error',
	code = 'INTERNAL_ERROR'
): AppError {
	if (isAppError(err)) return err;

	if (err instanceof Error) {
		return new AppError(code, err.message || fallbackMessage, 500, {
			cause: err
		});
	}

	if (isBackendErrorShape(err)) {
		const errCode = typeof err.code === 'string' && err.code.length > 0 ? err.code : code;
		const errMsg =
			typeof err.message === 'string' && err.message.length > 0 ? err.message : fallbackMessage;
		const status = typeof err.status === 'number' ? err.status : 500;
		return new AppError(errCode, errMsg, status);
	}

	return new AppError(
		code,
		typeof err === 'string' && err.length > 0 ? err : fallbackMessage,
		500
	);
}

/**
 * Wraps synchronous operations using `you-little-brat` AppError — eliminates raw try/catch in feature code.
 */
export function trySync<T>(fn: () => T, fallbackMessage?: string, code?: string): Result<T> {
	try {
		return { ok: true, data: fn() };
	} catch (err) {
		return { ok: false, error: toAppError(err, fallbackMessage, code) };
	}
}

/**
 * Wraps async operations using `you-little-brat` AppError — eliminates raw try/catch in feature code.
 */
export async function tryAsync<T>(
	fn: () => Promise<T>,
	fallbackMessage?: string,
	code?: string
): Promise<Result<T>> {
	try {
		return { ok: true, data: await fn() };
	} catch (err) {
		return { ok: false, error: toAppError(err, fallbackMessage, code) };
	}
}
