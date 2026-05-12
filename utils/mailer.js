import nodemailer from "nodemailer";

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.MAIL_USER,
    pass: process.env.MAIL_PASS,
  },
});

export async function sendWelcomeEmail(toEmail, userName) {
  await transporter.sendMail({
    from: `"IFC App" <${process.env.MAIL_USER}>`,
    to: toEmail,
    subject: "✅ Compte créé avec succès !",
    html: `
      <div style="font-family: sans-serif; max-width: 520px; margin: auto; border-radius: 12px; overflow: hidden; border: 1px solid #f0f0f0;">
        
        <!-- Header orange -->
        <div style="background: linear-gradient(135deg, #f97316, #fb923c); padding: 32px; text-align: center;">
          <h1 style="color: white; margin: 0; font-size: 24px;">🎉 Bienvenue sur IFC !</h1>
        </div>

        <!-- Body -->
        <div style="padding: 32px; background: #fff;">
          <p style="font-size: 16px; color: #333;">Bonjour <strong>${userName}</strong>,</p>
          <p style="color: #555; line-height: 1.6;">
            Ton compte a bien été créé avec succès. Tu peux maintenant accéder à la plateforme 
            et collaborer sur tes projets IFC en temps réel.
          </p>

          <!-- Features -->
          <div style="background: #fff7ed; border-radius: 8px; padding: 16px; margin: 24px 0;">
            <p style="margin: 0 0 8px; color: #f97316; font-weight: bold;">Ce qui t'attend :</p>
            <p style="margin: 4px 0; color: #555;">● Visualisation BIM 3D</p>
            <p style="margin: 4px 0; color: #555;">● Collaboration en temps réel</p>
            <p style="margin: 4px 0; color: #555;">● Annotations & Mesures</p>
          </div>

          <!-- CTA Button -->
          <div style="text-align: center; margin-top: 24px;">
            <a href="https://ton-app.com/login"
               style="background: #f97316; color: white; padding: 14px 32px;
                      border-radius: 8px; text-decoration: none;
                      font-weight: bold; font-size: 15px; display: inline-block;">
              Se connecter →
            </a>
          </div>
        </div>

        <!-- Footer -->
        <div style="background: #f9f9f9; padding: 16px; text-align: center;">
          <p style="color: #aaa; font-size: 12px; margin: 0;">
            Si tu n'es pas à l'origine de cette inscription, ignore cet email.
          </p>
        </div>

      </div>
    `,
  });
}