// ============================================================
// auth.routes.js — Identification légère par email + nom
// ============================================================
import express from "express";
import crypto  from "crypto";

const router = express.Router();

/**
 * POST /api/auth/login
 * Body : { email: string, nom: string }
 * Retourne un userId déterministe (hash stable de l'email) + les infos utilisateur.
 * Pas de mot de passe — identification collaborative simple.
 */
router.post("/login", (req, res) => {
  const { email, nom } = req.body;

  if (!email || !nom) {
    return res.status(400).json({
      success: false,
      message: "L'email et le nom sont requis."
    });
  }

  // userId stable = hash SHA-256 des 8 premiers chars de l'email (rejouable côté client)
  const userId = crypto
    .createHash("sha256")
    .update(email.toLowerCase().trim())
    .digest("hex")
    .slice(0, 16);

  return res.json({
    success: true,
    user: {
      userId,
      email: email.toLowerCase().trim(),
      nom:   nom.trim(),
    }
  });
});

export default router;