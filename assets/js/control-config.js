/* ==========================================================================
   LUMEED CONTROL PLANE — FIREBASE CONFIGURATION
   Dedicated Firebase project for remote application locking.

   The web API key is public by design (it ships in every Firebase web app).
   Firestore security rules are the real boundary: the control documents are
   world-readable (so the desktop apps can check them) and writable only by
   the allowlisted admin account.
   ========================================================================== */
window.LUMEED_CONTROL = {
  apiKey: 'AIzaSyCvhyPgif3Kp7FVr4p4hAN9P673oTHeAnE',
  authDomain: 'control-app-a4535.firebaseapp.com',
  projectId: 'control-app-a4535',
  appId: '1:595762338550:web:81cd7be0779fa04459ead7',
  collection: 'lumeed_app_control'
};
