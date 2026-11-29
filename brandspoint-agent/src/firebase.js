import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyCC_a821liVLfCAw5K4q5gJxe5SDl6u_88",
  authDomain: "brandsaiagent.firebaseapp.com",
  projectId: "brandsaiagent",
  storageBucket: "brandsaiagent.firebasestorage.app",
  messagingSenderId: "772541368355",
  appId: "1:772541368355:web:7df02a8b8f76de473a4996",
  measurementId: "G-HX1C5NB3KW"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize Firebase services
export const auth = getAuth(app);
export const db = getFirestore(app);
export default app;
