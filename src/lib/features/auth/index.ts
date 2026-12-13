import { transport, type TransportClient } from '../../adapters';
import type { AuthSession, AuthStatus, AuthUser, IssuedOtp, NewUser } from '../../domain';
import type { Result } from '../../errors';

export function getAuthStatus(client: TransportClient = transport): Promise<Result<AuthStatus>> {
	return client.call<AuthStatus>('auth_status');
}

export function loginWithOtp(
	mobile: string,
	otp: string,
	client: TransportClient = transport
): Promise<Result<AuthSession>> {
	return client.call<AuthSession>('login_with_otp', { mobile, otp });
}

export function logout(client: TransportClient = transport): Promise<Result<void>> {
	return client.call<void>('logout');
}

export function listUsers(client: TransportClient = transport): Promise<Result<AuthUser[]>> {
	return client.call<AuthUser[]>('list_users');
}

export function createUser(
	input: NewUser,
	client: TransportClient = transport
): Promise<Result<AuthUser>> {
	return client.call<AuthUser>('create_user', { input });
}

export function issueOtpForUser(
	mobile: string,
	client: TransportClient = transport
): Promise<Result<IssuedOtp>> {
	return client.call<IssuedOtp>('issue_otp_for_user', { mobile });
}
