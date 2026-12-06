import type { NextConfig } from "next";
import createMDX from "@next/mdx";

const nextConfig: NextConfig = {
	pageExtensions: ["js", "jsx", "md", "mdx", "ts", "tsx"],
	// e2e only: the PayHere flag-on dev server needs its own dir (playwright.config.ts).
	distDir: process.env.E2E_DIST_DIR || ".next",
	// The PayHere and QR-pay flags, inlined even when unset: otherwise server code would read
	// them at runtime and a wrangler var could open /api/payhere/* or /api/qr-pay/* while the
	// pricing page (built without the flag) hides the option.
	env: {
		NEXT_PUBLIC_PAYHERE_MODE: process.env.NEXT_PUBLIC_PAYHERE_MODE ?? "",
		NEXT_PUBLIC_QR_PAY: process.env.NEXT_PUBLIC_QR_PAY ?? "",
	},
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
