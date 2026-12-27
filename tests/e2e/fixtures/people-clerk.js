// Stands in for @clerk/nextjs with the person this browser belongs to. It proves nothing about Clerk's own screens.
import { cloneElement, useSyncExternalStore } from "react";
import { signedInNow, signIn, signOut, subscribeToSession } from "people-session";

const useSignedIn = () => useSyncExternalStore(subscribeToSession, signedInNow);
const user = { id: window.personHere.id, fullName: window.personHere.fullName, imageUrl: "", externalAccounts: [],
  delete: async () => { await window.deleteSignIn(); signOut(); } };
export const Show = ({ children, fallback }) => useSignedIn() ? children : fallback;
export const SignInButton = ({ children, forceRedirectUrl }) => cloneElement(children, { onClick: () => { signIn(); location.assign(forceRedirectUrl); } });
export const UserButton = () => null;
export const useUser = () => ({ user: useSignedIn() ? user : null });
export const useAuth = () => ({ isLoaded: true, isSignedIn: useSignedIn(), getToken: async () => null, sessionClaims: {} });
export const useClerk = () => ({ openUserProfile: () => {} });
export const useReverification = fetcher => fetcher;
