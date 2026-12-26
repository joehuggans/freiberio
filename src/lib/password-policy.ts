/**
 * @file Account password limits for setup, change and reset. The browser-only unlock
 * passphrase is checked separately in vault/setup.ts.
 */

export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Measure the actual input including whitespace so the form checks the same string
 * submitted for authentication.
 */
export function validAccountPassword(password: string) {
  return password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;
}
