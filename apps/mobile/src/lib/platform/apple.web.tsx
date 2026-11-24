/** Web: Sign in with Apple is not offered (the web app signs in with an email code). */
export async function isAppleSignInAvailable(): Promise<boolean> {
  return false;
}

export class AppleSignInCancelled extends Error {}

export async function requestAppleCredential(_hashedNonce: string): Promise<{ identityToken: string | null; fullName: string }> {
  throw new Error('Sign in with Apple is only available in the iPhone app.');
}

export function AppleButton(_props: { dark: boolean; disabled: boolean; onPress: () => void }) {
  return null;
}
