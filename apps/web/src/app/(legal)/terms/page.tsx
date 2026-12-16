import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL } from "@/lib/site";

export const metadata: Metadata = { title: "Terms of service" };

export default function TermsPage() {
  return (
    <>
      <h1>Terms of service</h1>
      <p>Last updated: 16 December 2026</p>
      <p>
        These terms apply when you use Loupe. By creating an account or using Loupe you agree to them. If you use Loupe for a
        company, you agree on its behalf.
      </p>

      <h2>Early access</h2>
      <p>
        Loupe is in early access and free to use for now. Features may change, and the service may occasionally be unavailable.
        We’ll give notice before introducing paid plans, and you won’t be charged without agreeing first.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>Give accurate sign-up information and keep your sign-in details safe.</li>
        <li>You’re responsible for activity in your account and for the people you invite to your workspace.</li>
        <li>Tell us promptly if you think your account has been misused.</li>
      </ul>

      <h2>Your content</h2>
      <p>
        You keep all rights to the designs, numbers, notes and other content you bring into Loupe. You give us permission to
        store and process that content only to provide Loupe to you and the people in your workspace. Make sure you have the
        right to import the files and data you connect.
      </p>

      <h2>Acceptable use</h2>
      <ul>
        <li>Don’t break the law, or upload content you aren’t allowed to share.</li>
        <li>Don’t try to access other people’s workspaces or data, or disrupt or overload the service.</li>
        <li>Don’t reverse-engineer Loupe or use it to build a competing product from our code.</li>
      </ul>

      <h2>Connected services</h2>
      <p>
        When you connect Figma, Google, Tableau or another tool, your use of that tool is also governed by its own terms. Loupe
        only reads the data you choose to connect.
      </p>

      <h2>Ending your use</h2>
      <p>
        You can stop using Loupe and delete your account at any time from Settings. We may suspend accounts that break these
        terms or put the service or other users at risk.
      </p>

      <h2>Disclaimers</h2>
      <p>
        Loupe is provided “as is”. Numbers shown in Loupe depend on the data you provide; please check important decisions
        against your source systems. To the extent the law allows, we aren’t liable for indirect or consequential losses, and
        our total liability is limited to the amount you paid us in the past twelve months (currently nothing, while Loupe is
        free).
      </p>

      <h2>Changes</h2>
      <p>We may update these terms. If a change is significant, we’ll update the date above and let account holders know.</p>

      <h2>Contact</h2>
      <p>
        Questions: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. See also our <Link href="/privacy">privacy policy</Link>.
      </p>
    </>
  );
}
