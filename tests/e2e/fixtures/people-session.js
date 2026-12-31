// The signed-in person for one browser, kept across reloads. window.personHere is who signs in when this browser does.
const key = "new-people-signed-in";
const listeners = new Set();
const changed = () => listeners.forEach(listener => listener());
export const signedInNow = () => localStorage.getItem(key) === "true";
export const subscribeToSession = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const signIn = () => { localStorage.setItem(key, "true"); };
export const signOut = () => { localStorage.removeItem(key); changed(); };
