// Envío opcional de alertas por correo. Solo se activa si están definidas las variables SMTP_*.
const nodemailer = require('nodemailer');

function configured() {
  return Boolean(process.env.SMTP_HOST && process.env.ALERT_EMAIL_TO);
}

async function sendPendingEmails(db, { log = console.log } = {}) {
  if (!configured()) return 0;
  const pending = db.prepare(`SELECT n.*, i.url FROM notifications n LEFT JOIN items i ON i.id=n.item_id
    WHERE n.emailed=0 ORDER BY n.id`).all();
  if (!pending.length) return 0;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  const text = pending.map((n) => `• ${n.message}${n.url ? `\n  ${n.url}` : ''}`).join('\n\n');
  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: process.env.ALERT_EMAIL_TO,
      subject: `Subastas: ${pending.length} alerta(s)`,
      text,
    });
    const mark = db.prepare('UPDATE notifications SET emailed=1 WHERE id=?');
    db.transaction(() => pending.forEach((n) => mark.run(n.id)))();
    log(`Correo enviado con ${pending.length} alerta(s)`);
    return pending.length;
  } catch (e) {
    log(`No se pudo enviar el correo: ${e.message}`);
    return 0;
  }
}

module.exports = { sendPendingEmails, configured };
