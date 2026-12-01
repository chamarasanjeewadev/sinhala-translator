import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { locales, type Locale } from "@/lib/i18n/config";
import { generateAlternates, localePath } from "@/lib/i18n/utils";
import { SUPPORT_EMAIL, WHATSAPP_NUMBER_DISPLAY, whatsappLink } from "@/lib/contact";
import { MAX_AUDIO_BYTES } from "@/lib/api/audio-input";

type Props = {
  params: Promise<{ locale: string }>;
};

// English for both locales until the Sinhala translation lands.
const TITLE = "HelaVoice API & MCP — Sinhala speech-to-text API";
const DESCRIPTION =
  "Transcribe Sinhala audio, such as WhatsApp voice notes, from your own software with the HelaVoice REST API, an MCP server for AI assistants, or a ChatGPT Custom GPT action.";
const MAX_MB = MAX_AUDIO_BYTES / (1024 * 1024);

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) return {};
  return {
    title: { absolute: TITLE },
    description: DESCRIPTION,
    alternates: generateAlternates(locale as Locale, "/developers"),
  };
}

const P = "mb-4 font-sans text-base leading-relaxed text-muted-ink";
const H2 = "mb-4 mt-12 font-sans text-2xl font-bold text-ink";
const H3 = "mb-3 mt-8 font-sans text-lg font-semibold text-ink";
const A = "font-semibold text-violet-ink underline underline-offset-4 hover:no-underline";
const C = "rounded bg-paper-3 px-1.5 py-0.5 font-mono text-[0.875em] text-ink";

function Code({ children, label }: { children: string; label: string }) {
  return (
    // Focusable so keyboard users can scroll long lines.
    <pre tabIndex={0} aria-label={label} className="mb-6 overflow-x-auto rounded-xl bg-night p-4 font-mono text-sm leading-relaxed text-on-night">
      <code>{children}</code>
    </pre>
  );
}

const c = (text: ReactNode) => <code className={C}>{text}</code>;

const ERRORS: Array<[number, string, string]> = [
  [400, "invalid_request", "Missing 'file' field or 'audio_url', or the body is not valid JSON / multipart."],
  [400, "invalid_url", "audio_url is not https, or it redirected to a non-https URL."],
  [400, "url_fetch_failed", "We could not download audio_url (HTTP error, network error or 30 s timeout)."],
  [400, "unsupported_format", "The audio type is not one of the supported formats."],
  [400, "empty_audio", "The audio file is empty."],
  [401, "missing_api_key", "No 'Authorization: Bearer ...' header."],
  [401, "invalid_api_key", "The key is wrong or has been revoked."],
  [402, "insufficient_credits", "Not enough credits for this audio. Nothing is charged."],
  [403, "account_suspended", "The account that owns the key is suspended."],
  [413, "file_too_large", `The audio is larger than ${MAX_MB} MB.`],
  [429, "rate_limited", "Too many requests with this key or from your IP address. Slow down and retry."],
  [500, "GENERATION_FAILED", "Transcription failed. Nothing is charged; retry."],
  [500, "billing_failed", "Charging credits failed, so no transcript is returned. Retry."],
  [500, "not_configured", "Transcription is not configured on our side. Contact us."],
  [503, "SERVICE_BUSY", "The transcription service is busy. Retry in a few minutes."],
  [503, "service_unavailable", "Temporary problem on our side. Retry."],
  [503, "auth_unavailable", "Key checking is temporarily unavailable. Retry."],
  [504, "request_expired", "The request ran for over 30 minutes and was cancelled. Nothing is charged; retry."],
];

const CURL_FILE = `curl https://helavoice.lk/api/v1/transcribe \\
  -H "Authorization: Bearer hv_live_YOUR_KEY" \\
  -F file=@voice.ogg \\
  -F conversation=false \\
  -F timestamps=false`;

const CURL_URL = `curl https://helavoice.lk/api/v1/transcribe \\
  -H "Authorization: Bearer hv_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"audio_url": "https://example.com/recordings/call-42.mp3", "conversation": true}'`;

const CURL_CREDITS = `curl https://helavoice.lk/api/v1/credits \\
  -H "Authorization: Bearer hv_live_YOUR_KEY"`;

const RESPONSE = `{
  "id": "6f1c2b9e-...",
  "text": "ආයුබෝවන්, මම හෙට උදේ දහයට එන්නම්.",
  "duration_seconds": 47,
  "credits_used": 1,
  "credits_remaining": 249
}`;

const ERROR_BODY = `{
  "error": {
    "code": "insufficient_credits",
    "message": "Not enough credits for this audio. Buy more at https://helavoice.lk/pricing."
  }
}`;

const MCP_JSON = `{
  "mcpServers": {
    "helavoice": {
      "type": "http",
      "url": "https://helavoice.lk/api/mcp",
      "headers": {
        "Authorization": "Bearer hv_live_YOUR_KEY"
      }
    }
  }
}`;

const MCP_CLI = `claude mcp add --transport http helavoice https://helavoice.lk/api/mcp \\
  --header "Authorization: Bearer hv_live_YOUR_KEY"`;

export default async function DevelopersPage({ params }: Props) {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) notFound();
  const lp = (path: string) => localePath(path, locale as Locale);

  return (
    <div lang="en" className="min-h-screen bg-paper">
      <div className="mx-auto max-w-3xl px-6 py-16 md:py-24">
        <h1 className="mb-3 font-sans text-3xl font-bold text-ink md:text-4xl">HelaVoice API &amp; MCP</h1>
        <p className={P}>
          Turn Sinhala speech into Sinhala text from your own software. Send a recording, such as a WhatsApp voice
          note from a customer, and get the transcript back as JSON. Use the REST API from your server, connect an AI
          assistant such as ChatGPT through MCP, or add HelaVoice to a ChatGPT Custom GPT.
        </p>

        <nav aria-label="On this page" className="mt-8 rounded-2xl border border-paper-3 bg-paper-2 p-5">
          <ul className="grid gap-2 font-sans text-[0.9375rem] sm:grid-cols-2">
            {[
              ["#key", "Getting a key"],
              ["#auth", "Authentication"],
              ["#whatsapp", "Transcribe a WhatsApp voice note"],
              ["#url", "Transcribe from a URL"],
              ["#response", "Response"],
              ["#billing", "Credits & billing"],
              ["#errors", "Errors"],
              ["#limits", "Limits"],
              ["#mcp", "MCP server"],
              ["#chatgpt-mcp", "Connect ChatGPT (MCP)"],
              ["#chatgpt", "ChatGPT Custom GPT"],
            ].map(([href, label]) => (
              <li key={href}>
                <a href={href} className={A}>
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <section aria-labelledby="key">
          <h2 id="key" className={H2}>Getting a key</h2>
          <p className={P}>
            API keys are issued to business accounts. Email us at{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className={A}>{SUPPORT_EMAIL}</a> or message us on WhatsApp at{" "}
            <a href={whatsappLink("Hi, we would like a HelaVoice API key.")} target="_blank" rel="noopener noreferrer" className={A}>
              {WHATSAPP_NUMBER_DISPLAY}
            </a>{" "}
            (chat only) and tell us a little about your use case.
          </p>
          <p className={P}>
            API usage draws on the same credit balance as your HelaVoice account. You can top up on the{" "}
            <Link href={lp("/pricing")} className={A}>pricing page</Link>.
          </p>
        </section>

        <section aria-labelledby="auth">
          <h2 id="auth" className={H2}>Authentication</h2>
          <p className={P}>
            Keys start with {c("hv_live_")}. Send yours in the {c("Authorization")} header of every request:
          </p>
          <Code label="Authorization header">{`Authorization: Bearer hv_live_YOUR_KEY`}</Code>
          <p className={P}>
            Treat the key like a password: keep it on your server, never in a mobile app or web page. If a key leaks,
            contact us straight away so we can revoke it.
          </p>
        </section>

        <section aria-labelledby="whatsapp">
          <h2 id="whatsapp" className={H2}>Transcribe a WhatsApp voice note</h2>
          <p className={P}>
            Media URLs from the WhatsApp Business API need your own WhatsApp access token, so we cannot download them,
            and passing one as {c("audio_url")} will not work. Instead, have your server download the voice note with
            your token, then upload the file to us as {c("multipart/form-data")} in a field named {c("file")}:
          </p>
          <Code label="Upload a voice note with curl">{CURL_FILE}</Code>
          <p className={P}>
            {c("conversation")} and {c("timestamps")} are optional ({c("true")} or {c("false")}, default false).
            Set {c("conversation=true")} to label the speakers in a multi-speaker recording, and{" "}
            {c("timestamps=true")} to add timestamps to the text. We detect the format from the file&apos;s type, or
            from its extension when the type is generic. If your file has no extension, set the type yourself, for
            example {c("-F \"file=@voice;type=audio/ogg\"")}.
          </p>
        </section>

        <section aria-labelledby="url">
          <h2 id="url" className={H2}>Transcribe from a URL</h2>
          <p className={P}>
            If the audio is already at a public https link, send JSON with {c("audio_url")} instead:
          </p>
          <Code label="Transcribe from a URL with curl">{CURL_URL}</Code>
          <p className={P}>
            The link must be https, including the final URL after any redirects, and must not need a login or
            token. We stop waiting for the download after 30 seconds. In JSON, {c("conversation")} and{" "}
            {c("timestamps")} are booleans.
          </p>
        </section>

        <section aria-labelledby="response">
          <h2 id="response" className={H2}>Response</h2>
          <p className={P}>A successful call returns HTTP 200 with:</p>
          <Code label="Example transcript response">{RESPONSE}</Code>
          <ul className="mb-6 list-disc space-y-2 pl-6 font-sans text-base leading-relaxed text-muted-ink">
            <li>{c("id")}: the saved transcription&apos;s id, or {c("null")} if saving it failed (the text is still returned).</li>
            <li>{c("text")}: the Sinhala transcript.</li>
            <li>{c("duration_seconds")}: the audio length we measured.</li>
            <li>{c("credits_used")} and {c("credits_remaining")}: what this call cost and your balance after it.</li>
          </ul>
          <h3 className={H3}>Check your balance</h3>
          <Code label="Get credit balance with curl">{CURL_CREDITS}</Code>
          <p className={P}>Returns {c("{\"credits\": 249}")}.</p>
        </section>

        <section aria-labelledby="billing">
          <h2 id="billing" className={H2}>Credits &amp; billing</h2>
          <ul className="mb-6 list-disc space-y-2 pl-6 font-sans text-base leading-relaxed text-muted-ink">
            <li>1 credit per started minute of audio, with a minimum of 1 credit per file. A 47-second note costs 1 credit; a 61-second note costs 2.</li>
            <li>We measure the length from the audio we actually transcribe, not from the file&apos;s metadata. The result is in {c("duration_seconds")}.</li>
            <li>
              If your balance is too low you get HTTP 402 {c("insufficient_credits")} and nothing is charged. This can
              also happen after transcription, when the measured length turns out longer than your balance covers; in
              that case no transcript is returned and nothing is charged.
            </li>
            <li>Failed transcriptions are not charged.</li>
          </ul>
        </section>

        <section aria-labelledby="errors">
          <h2 id="errors" className={H2}>Errors</h2>
          <p className={P}>Errors return a non-200 status and this body:</p>
          <Code label="Example error response">{ERROR_BODY}</Code>
          <div className="mb-6 overflow-x-auto rounded-xl border border-paper-3">
            <table className="w-full border-collapse text-left font-sans text-sm">
              <caption className="sr-only">API error codes</caption>
              <thead className="bg-paper-2 text-ink">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Code</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Meaning</th>
                </tr>
              </thead>
              <tbody className="text-muted-ink">
                {ERRORS.map(([status, code, meaning]) => (
                  <tr key={code} className="border-t border-paper-3 align-top">
                    <td className="px-4 py-3 font-mono text-ink">{status}</td>
                    <td className="px-4 py-3 font-mono text-ink">{code}</td>
                    <td className="px-4 py-3 leading-relaxed">{meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={P}>
            Read the HTTP status first; we may add new codes. Retry 429 and 5xx errors after a short wait.
          </p>
        </section>

        <section aria-labelledby="limits">
          <h2 id="limits" className={H2}>Limits</h2>
          <ul className="mb-6 list-disc space-y-2 pl-6 font-sans text-base leading-relaxed text-muted-ink">
            <li>Maximum file size: {MAX_MB} MB per request.</li>
            <li>Formats: OGG/Opus (WhatsApp voice notes), MP3, M4A (audio/mp4), AAC, WAV, FLAC and WebM.</li>
            <li>Rate limit: 60 requests per minute per API key, shared by transcription, credit checks and MCP tool calls (MCP setup and tool listing are free), plus 300 requests per minute per IP address. Above that you get HTTP 429.</li>
            <li>One file per request; the transcript comes back in the same response, so long recordings take longer to answer.</li>
          </ul>
        </section>

        <section aria-labelledby="mcp">
          <h2 id="mcp" className={H2}>MCP server</h2>
          <p className={P}>
            Connect an AI assistant that supports the Model Context Protocol to{" "}
            {c("https://helavoice.lk/api/mcp")} (Streamable HTTP). Authenticate with the same{" "}
            {c("Authorization: Bearer")} header as the REST API, or sign in with OAuth: apps that offer an OAuth
            sign-in, such as ChatGPT, send you to helavoice.lk to log in and approve the connection, and then use your
            account&apos;s credits. No API key is needed for that. It offers three tools:
          </p>
          <ul className="mb-6 list-disc space-y-2 pl-6 font-sans text-base leading-relaxed text-muted-ink">
            <li>
              {c("transcribe_audio")}: arguments {c("audio_url")} (required, a public https link),{" "}
              {c("conversation")} and {c("timestamps")} (optional booleans). Same formats, limits and billing as the
              REST API.
            </li>
            <li>
              {c("text_to_speech")}: arguments {c("text")} (required, Sinhala text, up to 1,400 characters) and{" "}
              {c("voice")} (optional, for example {c("Kore")} or {c("Puck")}). Returns {c("audio_url")}, a WAV link
              that works for 24 hours. Same price as the website: 700 free characters per account, then 1 credit per
              started 700 characters.
            </li>
            <li>{c("get_credit_balance")}: no arguments; returns your remaining credits.</li>
          </ul>
          <p className={P}>For clients that accept a server URL with custom headers, add:</p>
          <Code label="MCP client configuration">{MCP_JSON}</Code>
          <p className={P}>In Claude Code, the same thing from the command line:</p>
          <Code label="Add the MCP server in Claude Code">{MCP_CLI}</Code>
          <p className={P}>
            Long recordings can take a while to transcribe, and some MCP clients give up after about 60 seconds; for
            long files, use the REST API.
          </p>

          <h3 id="chatgpt-mcp" className={H3}>Connect ChatGPT</h3>
          <ol className="mb-6 list-decimal space-y-2 pl-6 font-sans text-base leading-relaxed text-muted-ink">
            <li>
              In ChatGPT on the web, open{" "}
              <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer" className={A}>Plugins</a>,
              select the plus button, then Add custom MCP server.
            </li>
            <li>
              Name it HelaVoice, enter {c("https://helavoice.lk/api/mcp")} as the server URL, and choose OAuth for
              authentication.
            </li>
            <li>Review the warning, continue, and create and install the plugin.</li>
            <li>When ChatGPT asks, log in to HelaVoice and select Approve.</li>
            <li>
              In a chat, type {c("@")}, pick HelaVoice, and ask it to transcribe a public link to a Sinhala voice note
              or to read some Sinhala text aloud.
            </li>
          </ol>
          <p className={P}>
            ChatGPT asks before it runs a tool that uses credits. To disconnect, remove the plugin in ChatGPT; an access token that was already issued stops working within about an hour.
          </p>
        </section>

        <section aria-labelledby="chatgpt">
          <h2 id="chatgpt" className={H2}>ChatGPT Custom GPT</h2>
          <ol className="mb-6 list-decimal space-y-2 pl-6 font-sans text-base leading-relaxed text-muted-ink">
            <li>In your Custom GPT, open Configure, then Actions, and create a new action.</li>
            <li>Choose Import from URL and enter {c("https://helavoice.lk/api/v1/openapi.json")}.</li>
            <li>Under Authentication choose API Key, set Auth Type to Bearer, and paste your key.</li>
          </ol>
          <p className={P}>
            The GPT sends us a public https link to the audio ({c("audio_url")}). It cannot transcribe a voice note
            you attach in the chat, so put the recording somewhere reachable by link first.
          </p>
        </section>

        <p className="mt-12 font-sans text-base leading-relaxed text-muted-ink">
          Questions? Email <a href={`mailto:${SUPPORT_EMAIL}`} className={A}>{SUPPORT_EMAIL}</a> or visit{" "}
          <Link href={lp("/support")} className={A}>support</Link>.
        </p>
      </div>
    </div>
  );
}
