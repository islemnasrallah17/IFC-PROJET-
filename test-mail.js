// backend/test-mail.js
import "dotenv/config";
import { sendWelcomeEmail } from "./utils/mailer.js";

// Mets un email RÉEL où tu peux vérifier (ton Gmail, Outlook...)
await sendWelcomeEmail("nasrallahislem54@gmail.com", "ISLEM");

console.log("✅ Email envoyé ! Vérifie ta boîte mail.");