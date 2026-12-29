import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, setPersistence, browserLocalPersistence } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'firebase/firestore';

let firebaseConfig = { apiKey: "" };

try {
  if (typeof __firebase_config !== 'undefined' && __firebase_config) {
    firebaseConfig = JSON.parse(__firebase_config);
  } else {
    firebaseConfig = {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "",
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "",
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "",
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
      appId: import.meta.env.VITE_FIREBASE_APP_ID || ""
    };
  }
} catch (e) {
  console.warn("No se pudo cargar la configuración de Firebase");
}

export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey);

console.log("Firebase API Key detectada:", isFirebaseConfigured ? "✅ SÍ" : "❌ NO (¡Variables de entorno faltantes!)");

let appInstance = null;
let authInstance = null;
let firestoreInstance = null;

if (isFirebaseConfigured) {
  try {
    appInstance = initializeApp(firebaseConfig);
    authInstance = getAuth(appInstance);

    setPersistence(authInstance, browserLocalPersistence)
      .then(() => console.log("🔒 Persistencia de sesión anclada correctamente"))
      .catch((error) => console.error("Error al anclar la persistencia:", error));

    try {
      firestoreInstance = initializeFirestore(appInstance, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager()
        })
      });
    } catch {
      firestoreInstance = getFirestore(appInstance);
    }
  } catch (error) {
    console.warn("Error inicializando Firebase:", error?.message || error);
  }
}

export const app = appInstance;
export const auth = authInstance;
export const db = firestoreInstance;
export const googleProvider = new GoogleAuthProvider();

export const appId = typeof __app_id !== 'undefined' ? __app_id : (import.meta.env.VITE_FIREBASE_APP_ID || 'app-bluher-official');
export const URL_GOOGLE_SCRIPT = import.meta.env.VITE_GOOGLE_SCRIPT_URL || '';
export const WORKER_GEMINI_URL = import.meta.env.VITE_GEMINI_WORKER_URL || '';
