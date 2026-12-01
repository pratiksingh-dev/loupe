/**
 * Transactional email. Providers are picked from env so hosting stays swappable:
 *  - BREVO_API_KEY  → Brevo HTTP API (free tier; verify a single sender address, no domain needed)
 *  - RESEND_API_KEY → Resend HTTP API (needs a verified domain to email anyone)
 *  - none           → console (local dev: codes are printed to the API logs)
 * HTTP APIs only: free hosts (e.g. Render) block outbound SMTP ports.
 */
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSender {
  kind: "brevo" | "resend" | "console";
  send(msg: EmailMessage): Promise<void>;
}

export function parseFrom(from: string) {
  const m = from.match(/^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/);
  return m ? { name: m[1] || "Loupe", email: m[2]! } : { name: "Loupe", email: from.trim() };
}

export function createEmailSender(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): EmailSender {
  const from = env.EMAIL_FROM ?? "Loupe <no-reply@loupe.local>";

  if (env.BREVO_API_KEY) {
    return {
      kind: "brevo",
      async send(msg) {
        const res = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: { "api-key": env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            sender: parseFrom(from),
            to: [{ email: msg.to }],
            subject: msg.subject,
            htmlContent: msg.html,
            textContent: msg.text,
          }),
        });
        if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 300)}`);
      },
    };
  }

  if (env.RESEND_API_KEY) {
    return {
      kind: "resend",
      async send(msg) {
        const res = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
          body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
        });
        if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
      },
    };
  }

  return {
    kind: "console",
    async send(msg) {
      console.log(`\n✉️  [email to ${msg.to}] ${msg.subject}\n${msg.text}\n`);
    },
  };
}

/* ---------------- templates ---------------- */

const PURPOSE = {
  "email-verification": { subject: "Your Loupe verification code", lead: "Use this code to verify your email and finish creating your Loupe account." },
  "forget-password": { subject: "Reset your Loupe password", lead: "Use this code to choose a new password for your Loupe account." },
  "sign-in": { subject: "Your Loupe sign-in code", lead: "Use this code to sign in to Loupe." },
  "change-email": { subject: "Confirm your new email", lead: "Use this code to confirm your new email address for Loupe." },
} as const;

export type OtpPurpose = keyof typeof PURPOSE;

export function otpEmail(to: string, otp: string, purpose: OtpPurpose, minutes = 10): EmailMessage {
  const { subject, lead } = PURPOSE[purpose];
  const spaced = otp.split("").join(" ");
  const text = `${lead}\n\n${otp}\n\nThis code expires in ${minutes} minutes. If you didn't request it, you can ignore this email.\n\n— Loupe`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border-radius:16px;border:1px solid #e4e4e7">
<tr><td style="padding:32px 32px 8px">
<div style="display:inline-block;width:36px;height:36px;border-radius:10px;background:#6d4aff;color:#fff;font-weight:700;font-size:18px;line-height:36px;text-align:center">L</div>
<h1 style="font-size:20px;margin:20px 0 8px">${subject}</h1>
<p style="margin:0;font-size:14px;line-height:1.6;color:#52525b">${lead}</p>
</td></tr>
<tr><td style="padding:20px 32px">
<div style="font-size:32px;font-weight:700;letter-spacing:6px;text-align:center;background:#f4f4f5;border-radius:12px;padding:18px 0;font-family:ui-monospace,Menlo,Consolas,monospace">${spaced}</div>
</td></tr>
<tr><td style="padding:0 32px 32px">
<p style="margin:0;font-size:13px;line-height:1.6;color:#71717a">This code expires in ${minutes} minutes. If you didn't request it, you can safely ignore this email.</p>
</td></tr></table>
<p style="font-size:12px;color:#a1a1aa;margin-top:16px">Sent to ${to} by Loupe</p>
</td></tr></table></body></html>`;
  return { to, subject, html, text };
}
