import client from "../db.js";

/* ══ Fonction interne — log automatique ══ */
const log = async (userName, userEmail, action, target = "") => {
  try {
    await client.query(
      "INSERT INTO activity_log (user_name, user_email, action, target) VALUES ($1, $2, $3, $4)",
      [userName || "Inconnu", userEmail || "", action, target]
    );
  } catch (err) {
    console.error("ERROR (log):", err.message);
  }
};

/* ══ Ajouter un utilisateur ══ */
export const addUser = async (req, res) => {
  try {
    const { nom, email, motdepasse, role } = req.body;
    if (!nom || !email || !motdepasse)
      return res.json({ success: false, message: "Tous les champs sont obligatoires." });

    const check = await client.query("SELECT id FROM users WHERE email = $1", [email]);
    if (check.rows.length > 0)
      return res.json({ success: false, message: "Email déjà utilisé." });

    const result = await client.query(
      "INSERT INTO users (nom, email, motdepasse, role) VALUES ($1, $2, $3, $4) RETURNING id, nom, email, role, created_at",
      [nom, email, motdepasse, role || "ouvrier"]
    );

    // ✅ Log automatique
    await log("Système", "", "Nouvel utilisateur créé", `${nom} (${email})`);

    return res.json({ success: true, user: result.rows[0] });
  } catch (err) {
    console.error("ERROR (add):", err.message);
    return res.status(500).json({ success: false, message: "Erreur serveur : " + err.message });
  }
};

/* ══ Connexion ══ */
export const loginUser = async (req, res) => {
  try {
    const { email, motdepasse } = req.body;
    if (!email || !motdepasse)
      return res.json({ success: false, message: "Email et mot de passe obligatoires." });

    const result = await client.query(
      "SELECT id, nom, email, motdepasse, role FROM users WHERE email = $1", [email]
    );
    if (result.rows.length === 0)
      return res.json({ success: false, message: "Aucun compte trouvé avec cet email." });

    const user = result.rows[0];
    if (motdepasse !== user.motdepasse)
      return res.json({ success: false, message: "Mot de passe incorrect." });

    // ✅ Log automatique
    await log(user.nom, user.email, "Connexion", "Dashboard");

    return res.json({
      success: true,
      user: { id: user.id, nom: user.nom, email: user.email, role: user.role }
    });
  } catch (err) {
    console.error("ERROR (login):", err.message);
    return res.status(500).json({ success: false, message: "Erreur serveur : " + err.message });
  }
};

/* ══ Liste des utilisateurs ══ */
export const getUsers = async (req, res) => {
  try {
    const result = await client.query(
      "SELECT id, nom, email, role, created_at FROM users ORDER BY id ASC"
    );
    return res.json({ success: true, users: result.rows });
  } catch (err) {
    console.error("ERROR (getUsers):", err.message);
    return res.status(500).json({ success: false, message: "Erreur serveur : " + err.message });
  }
};

/* ══ Changer le rôle ══ */
export const changeRole = async (req, res) => {
  try {
    const { userId, newRole, adminId } = req.body;
    if (!userId || !newRole)
      return res.json({ success: false, message: "userId et newRole sont obligatoires." });

    const adminCheck = await client.query(
      "SELECT nom, email, role FROM users WHERE id = $1", [adminId]
    );
    if (adminCheck.rows.length === 0 || adminCheck.rows[0].role !== "admin")
      return res.status(403).json({ success: false, message: "Accès refusé." });

    const validRoles = ["admin", "designer", "ouvrier", "Chef de projet"];
    if (!validRoles.includes(newRole))
      return res.json({ success: false, message: "Rôle invalide." });

    // Récupérer le nom de l'utilisateur ciblé
    const targetUser = await client.query(
      "SELECT nom, email FROM users WHERE id = $1", [userId]
    );

    await client.query("UPDATE users SET role = $1 WHERE id = $2", [newRole, userId]);

    // ✅ Log automatique — qui a fait quoi sur qui
    const admin  = adminCheck.rows[0];
    const target = targetUser.rows[0];
    await log(
      admin.nom,
      admin.email,
      "Changement de rôle",
      `${target.nom} (${target.email}) → ${newRole}`
    );

    return res.json({ success: true, message: "Rôle mis à jour." });
  } catch (err) {
    console.error("ERROR (changeRole):", err.message);
    return res.status(500).json({ success: false, message: "Erreur serveur : " + err.message });
  }
};

/* ══ Ajouter un log (route POST /api/activity-log) ══ */
export const addActivityLog = async (req, res) => {
  const { userName, userEmail, action, target } = req.body;
  try {
    await log(userName, userEmail, action, target);
    return res.json({ success: true });
  } catch (err) {
    console.error("ERROR (addActivityLog):", err.message);
    return res.status(500).json({ success: false, message: "Erreur serveur." });
  }
};

/* ══ Récupérer les logs (route GET /api/activity-log) ══ */
export const getActivityLog = async (req, res) => {
  try {
    const result = await client.query(
      "SELECT * FROM activity_log ORDER BY created_at DESC"
    );
    return res.json({ success: true, logs: result.rows });
  } catch (err) {
    console.error("ERROR (getActivityLog):", err.message);
    return res.status(500).json({ success: false, message: "Erreur serveur." });
  }
};