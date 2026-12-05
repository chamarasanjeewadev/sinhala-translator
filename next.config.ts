import type { NextConfig } from "next";
import createMDX from "@next/mdx";

const nextConfig: NextConfig = {
	pageExtensions: ["js", "jsx", "md", "mdx", "ts", "tsx"],
	// e2e only: the PayHere flag-on dev server needs its own dir (playwright.config.ts).
	distDir: process.env.E2E_DIST_DIR || ".next",
	// The PayHere flag, inlined even when unset: otherwise server code would read it at
	// runtime and a wrangler var could open /api/payhere/* while the page stays in dollars.
	env: { NEXT_PUBLIC_PAYHERE_MODE: process.env.NEXT_PUBLIC_PAYHERE_MODE ?? "" },
	// The OAuth consent page must never be framed (clickjacking on Approve).
	async headers() {
		return [
			{
				source: "/:locale(si)?/oauth/consent",
				headers: [
					{ key: "X-Frame-Options", value: "DENY" },
					{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
				],
			},
		];
	},
};

const withMDX = createMDX({});

export default withMDX(nextConfig);

// Enable calling `getCloudflareContext()` in `next dev`.
// See https://opennext.js.org/cloudflare/bindings#local-access-to-bindings.
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
initOpenNextCloudflareForDev();
