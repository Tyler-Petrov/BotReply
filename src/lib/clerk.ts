import type { BrowserClerk, ClerkUIConstructor } from '@clerk/shared/types';
import { loadClerkJSScript, loadClerkUIScript } from '@clerk/shared/loadClerkJsScript';

let loading: Promise<BrowserClerk> | undefined;
export function clerk(publishableKey: string) {
  return (loading ??= startClerk(publishableKey).catch((error) => {
    loading = undefined;
    throw error;
  }));
}
async function startClerk(publishableKey: string) {
  await Promise.all([loadClerkJSScript({ publishableKey }), loadClerkUIScript({ publishableKey })]);
  const sdk = window as typeof window & {
    Clerk: BrowserClerk;
    __internal_ClerkUICtor: ClerkUIConstructor;
  };
  const client = sdk.Clerk;
  await client.load({
    ui: { ClerkUI: sdk.__internal_ClerkUICtor },
    signInUrl: '/signin',
    signUpUrl: '/signup',
    signInForceRedirectUrl: '/',
    signUpForceRedirectUrl: '/',
    afterSignOutUrl: '/signin',
    appearance: {
      variables: {
        colorPrimary: '#a983ff',
        colorPrimaryForeground: '#100b1f',
        colorBackground: '#1e1d25',
        colorForeground: '#f7f5fc',
        colorMutedForeground: '#b8b4c8',
        colorInput: '#14131b',
        colorInputForeground: '#fff',
        colorNeutral: '#fff',
        colorDanger: '#ff929c',
        borderRadius: '12px',
        fontFamily: 'Inter Variable, sans-serif',
        fontSize: '15px'
      },
      elements: {
        cardBox: { width: '100%', boxShadow: '0 24px 80px #05040b50', border: '1px solid #ffffff17' },
        rootBox: { width: '100%' },
        card: { padding: '28px 24px' },
        socialButtonsBlockButton: { minHeight: '46px' },
        formButtonPrimary: { minHeight: '44px' },
        formFieldInput: { minHeight: '44px' }
      }
    }
  });
  return client;
}
