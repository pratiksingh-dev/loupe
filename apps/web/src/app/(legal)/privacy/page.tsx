import type { Metadata } from "next";
import { CONTACT_EMAIL } from "@/lib/site";

export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy policy</h1>
      <p>Last updated: 16 December 2026</p>
      <p>
        Loupe (“we”, “us”) helps product designers see how their designs perform by connecting design files with product
        numbers. This policy explains what we collect, why, and the choices you have. We keep it short and specific to what
        Loupe actually does today.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <b>Account details</b>: your name, email address and, if you sign in with Google or Figma, your profile picture and
          that service’s account ID. If you use a password, we store only a secure hash of it, never the password itself.
        </li>
        <li>
          <b>Figma data you choose to import</b>: when you connect Figma and import a file, we read that file (read-only) and
          store its frame names, prototype links and preview images so we can show your flows. We never change your Figma
          files.
        </li>
        <li>
          <b>Numbers you add</b>: funnel and analytics figures you upload (for example CSV exports) or connect from tools such
          as Tableau, plus research notes, ideas and comments you write in Loupe.
        </li>
        <li>
          <b>Connection tokens</b>: access tokens that let Loupe read from tools you connect. They are encrypted before being
          stored.
        </li>
        <li>
          <b>Basic technical data</b>: your sign-in session, and the IP address and browser type recorded with it, used to keep
          your account secure.
        </li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To run Loupe for you: sign you in, show your flows and numbers, and keep your workspace in sync.</li>
        <li>To send account emails you need, such as verification and password-reset codes. We don’t send marketing email.</li>
        <li>To keep the service secure and fix problems.</li>
      </ul>
      <p>We do not sell your data, use it for advertising, or use your designs or numbers to train AI models.</p>

      <h2>Who can see your data</h2>
      <p>
        Your data belongs to your workspace. Only people you invite to that workspace can see it, with the role you give them.
        We use a small number of providers to run Loupe, who process data only on our behalf:
      </p>
      <ul>
        <li>Vercel (website hosting) and Render (application servers)</li>
        <li>Neon (database)</li>
        <li>Brevo (sending verification and password-reset emails)</li>
        <li>Google and Figma, only if you choose to sign in or connect with them</li>
      </ul>
      <p>We may disclose information if the law requires it.</p>

      <h2>Cookies</h2>
      <p>
        Loupe uses a single essential cookie to keep you signed in, and stores your light/dark theme preference in your
        browser. We don’t use advertising or tracking cookies.
      </p>

      <h2>Keeping and deleting your data</h2>
      <p>
        We keep your data while your account is active. You can remove an imported file at any time, disconnect a tool from
        Integrations, or delete your account from Settings, which permanently deletes your account and any workspace where you
        are the only member, with everything in it.
      </p>

      <h2>Your rights</h2>
      <p>
        You can ask to see, correct, export or delete your personal data by emailing us. If you are in a region with data
        protection laws (such as the EU, UK or India), you have the rights those laws give you, and we will respond within the
        time they require.
      </p>

      <h2>Security</h2>
      <p>
        Connections are encrypted (HTTPS), connection tokens are encrypted at rest, and passwords are hashed. No system is
        perfectly secure, but we work to protect your data and will tell you promptly if a breach affects you.
      </p>

      <h2>Children</h2>
      <p>Loupe is a work tool and isn’t meant for anyone under 16.</p>

      <h2>Changes</h2>
      <p>If we change this policy in a meaningful way, we’ll update the date above and let account holders know.</p>

      <h2>Contact</h2>
      <p>
        Questions or requests: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
    </>
  );
}
