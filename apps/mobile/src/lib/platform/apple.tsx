import * as AppleAuthentication from 'expo-apple-authentication';
import { Platform } from 'react-native';
import { radius } from '@/ui/theme';

/** iOS: native Sign in with Apple. */
export async function isAppleSignInAvailable(): Promise<boolean> {
  return Platform.OS === 'ios' ? AppleAuthentication.isAvailableAsync() : false;
}

export class AppleSignInCancelled extends Error {}

export async function requestAppleCredential(hashedNonce: string): Promise<{ identityToken: string | null; fullName: string }> {
  try {
    const c = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce: hashedNonce,
    });
    return { identityToken: c.identityToken, fullName: [c.fullName?.givenName, c.fullName?.familyName].filter(Boolean).join(' ') };
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') throw new AppleSignInCancelled();
    throw e;
  }
}

export function AppleButton({ dark, disabled, onPress }: { dark: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <AppleAuthentication.AppleAuthenticationButton
      buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
      buttonStyle={dark ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
      cornerRadius={radius.md}
      style={{ height: 50, opacity: disabled ? 0.5 : 1 }}
      onPress={() => {
        if (!disabled) onPress();
      }}
    />
  );
}
