import type { LegalDoc } from "@/components/legal-page";

const en: LegalDoc = {
  title: "Privacy Policy",
  updated: "Last updated: December 15, 2026",
  intro: [
    "HelaVoice (\"we\", \"us\") provides Sinhala audio transcription and translation through the helavoice.lk website and the HelaVoice mobile app (together, the \"Service\"). This policy explains what data we collect, how we use it, and the choices you have.",
  ],
  sections: [
    {
      heading: "Information we collect",
      body: [
        "Account information: your email address, and your name if you sign in with Google or Apple. We use this to create and secure your account.",
        "Content you send to our AI features: audio you record or upload, text you type or paste, and images of pages you scan. This content is transmitted securely to our servers and on to Google's Gemini AI service to produce your transcription, translation, spoken audio or scanned text (see \"Use of Google AI\" below). We do not keep a copy of your audio or scanned images after the result is produced. On video subtitles, the video stays on your device and only its audio is sent.",
        "Transcripts and translations: the text results of your transcriptions and any translations or edits you make are stored in your account so you can access them later.",
        "Purchase and credit history: records of credit purchases and credit usage. Payments are processed by Stripe (web) or Apple (iOS app); we never see or store your full card details.",
        "Technical usage data: basic processing metadata such as audio duration and API token counts, used for cost monitoring and abuse prevention. We also use Google Analytics through Google Tag to understand aggregate website usage, including interactions with free tools such as the QR code generator.",
      ],
    },
    {
      heading: "How we use your information",
      body: [
        "To provide the Service: transcribing your audio, storing your transcripts, translating text, and maintaining your credit balance.",
        "To process payments and prevent fraud or abuse of the Service.",
        "To respond to support requests and to send essential service communications. We do not sell your personal data, and we do not use your audio or transcripts to train AI models.",
      ],
    },
    {
      heading: "Third-party processors",
      body: [
        "We rely on a small number of service providers to operate the Service, each processing data on our behalf: Supabase (authentication and database hosting), Google (Gemini API for transcription and translation, and Google Analytics for website usage analytics), Cloudflare (hosting and content delivery), Stripe (web payments), Apple and RevenueCat (iOS in-app purchases).",
      ],
    },
    {
      heading: "Use of Google AI",
      body: [
        "Our transcription, translation, live interpreter, text-to-speech and scan-to-text features are powered by Google's Gemini, a third-party generative AI service. When you use one of them, the audio, text or image you submit is sent to Google to be processed and the result comes back to you. The mobile app also tells you this on its welcome screen before you sign up.",
        "Google processes this content under its Gemini API terms and data-handling commitments. We send only what the feature needs, and we do not use your content to train AI models. Please do not submit content you are not comfortable having processed by Google's AI, and note that recordings of other people may require their consent.",
      ],
    },
    {
      heading: "Data retention",
      body: [
        "Audio recordings and scanned images are processed transiently and are not retained after the result is produced. Transcripts, translations, account details and purchase history are kept until you delete them or delete your account.",
        "When you delete a transcription, it disappears from your library immediately. It is flagged as deleted rather than erased straight away, so a copy may remain in our database until you delete your account. When you delete your account, your account data, transcripts and credit history are permanently deleted; residual copies in encrypted backups are purged within 30 days.",
        "Records of payments you made are kept after account deletion with your identity removed, because we need them for accounting and tax purposes.",
      ],
    },
    {
      heading: "Your rights and choices",
      body: [
        "You can view, edit and delete your transcriptions at any time from the app or website.",
        "You can delete your account and all associated data at any time from the mobile app (Profile → Delete Account) or by emailing us. See helavoice.lk/account-delete for details.",
        "Depending on where you live, you may also have rights to access, correct, or export your personal data, and to lodge a complaint with a supervisory authority. Contact us to exercise these rights.",
      ],
    },
    {
      heading: "Security",
      body: [
        "All data is encrypted in transit using TLS. Access to stored data is restricted by row-level security so that each user can only access their own content.",
      ],
    },
    {
      heading: "Children",
      body: [
        "The Service is not directed at children under 13, and we do not knowingly collect personal information from them.",
      ],
    },
    {
      heading: "Changes to this policy",
      body: [
        "We may update this policy from time to time. Material changes will be announced on this page with an updated revision date.",
      ],
    },
    {
      heading: "Contact",
      body: [
        "For privacy questions or data requests, contact us at hi@helavoice.lk.",
      ],
    },
  ],
};

const si: LegalDoc = {
  title: "පෞද්ගලිකත්ව ප්‍රතිපත්තිය",
  updated: "අවසන් යාවත්කාලීනය: 2026 දෙසැම්බර් 15",
  intro: [
    "HelaVoice (\"අපි\") helavoice.lk වෙබ් අඩවිය සහ HelaVoice ජංගම යෙදුම හරහා සිංහල ශ්‍රව්‍ය පිටපත් කිරීමේ සහ පරිවර්තන සේවාවක් (\"සේවාව\") සපයයි. මෙම ප්‍රතිපත්තියෙන් අප එකතු කරන දත්ත, ඒවා භාවිතා කරන ආකාරය සහ ඔබට ඇති තේරීම් පැහැදිලි කෙරේ.",
  ],
  sections: [
    {
      heading: "අප එකතු කරන තොරතුරු",
      body: [
        "ගිණුම් තොරතුරු: ඔබගේ විද්‍යුත් තැපැල් ලිපිනය සහ Google හෝ Apple හරහා පුරනය වන විට ඔබගේ නම. මේවා ඔබගේ ගිණුම සෑදීමට සහ ආරක්ෂා කිරීමට භාවිතා කෙරේ.",
        "ඔබ AI විශේෂාංග වෙත යවන අන්තර්ගතය: ඔබ පටිගත කරන හෝ උඩුගත කරන ශ්‍රව්‍ය, ඔබ ටයිප් කරන හෝ ඇලවෙන පෙළ සහ ඔබ ස්කෑන් කරන පිටු රූප. පිටපත, පරිවර්තනය, කටහඬ හෝ ස්කෑන් කළ පෙළ සෑදීම සඳහා මේවා ආරක්ෂිතව අපගේ සේවාදායක වෙත සහ Google Gemini AI සේවාව වෙත යවනු ලැබේ (පහත \"Google AI භාවිතය\" බලන්න). ප්‍රතිඵලය සෑදූ පසු ඔබගේ ශ්‍රව්‍ය හෝ ස්කෑන් රූප අප ළඟ තබා නොගනිමු. වීඩියෝ උපශීර්ෂවල දී වීඩියෝව ඔබගේ උපාංගයේම පවතින අතර එහි ශ්‍රව්‍යය පමණක් යවනු ලැබේ.",
        "පිටපත් සහ පරිවර්තන: ඔබගේ පිටපත්, පරිවර්තන සහ සංස්කරණ ඔබට පසුව ලබා ගත හැකි වන පරිදි ඔබගේ ගිණුමේ ගබඩා කෙරේ.",
        "මිලදී ගැනීම් සහ ක්‍රෙඩිට් ඉතිහාසය: ක්‍රෙඩිට් මිලදී ගැනීම් සහ භාවිත වාර්තා. ගෙවීම් Stripe (වෙබ්) හෝ Apple (iOS යෙදුම) මගින් සිදු කෙරෙන අතර ඔබගේ සම්පූර්ණ කාඩ්පත් විස්තර අප කිසි විටෙක නොදකිමු, ගබඩා නොකරමු.",
        "තාක්ෂණික භාවිත දත්ත: පිරිවැය නිරීක්ෂණය සහ අවභාවිත වැළැක්වීම සඳහා ශ්‍රව්‍ය කාලසීමාව වැනි මූලික දත්ත. QR කේත ජනකය වැනි නොමිලේ මෙවලම් භාවිතා කරන ආකාරය ඇතුළුව වෙබ් අඩවියේ සමස්ත භාවිතය තේරුම් ගැනීමට අප Google Tag හරහා Google Analytics ද භාවිතා කරමු.",
      ],
    },
    {
      heading: "තොරතුරු භාවිතා කරන ආකාරය",
      body: [
        "සේවාව සැපයීමට: ශ්‍රව්‍ය පිටපත් කිරීම, පිටපත් ගබඩා කිරීම, පරිවර්තනය සහ ඔබගේ ක්‍රෙඩිට් ශේෂය පවත්වාගෙන යාම.",
        "ගෙවීම් සැකසීමට සහ වංචා හෝ අවභාවිත වැළැක්වීමට.",
        "සහාය ඉල්ලීම්වලට ප්‍රතිචාර දැක්වීමට. ඔබගේ පෞද්ගලික දත්ත අප විකුණන්නේ නැති අතර, ඔබගේ ශ්‍රව්‍ය හෝ පිටපත් AI ආකෘති පුහුණු කිරීමට භාවිතා නොකරමු.",
      ],
    },
    {
      heading: "තෙවන පාර්ශ්ව සැකසුම්කරුවන්",
      body: [
        "සේවාව ක්‍රියාත්මක කිරීමට අප විශ්වාසදායක සේවා සපයන්නන් කිහිප දෙනෙකු භාවිතා කරමු: Supabase (සත්‍යාපනය සහ දත්ත සමුදාය), Google (පිටපත් කිරීම සහ පරිවර්තනය සඳහා Gemini API සහ වෙබ් භාවිත විශ්ලේෂණ සඳහා Google Analytics), Cloudflare (සත්කාරකත්වය), Stripe (වෙබ් ගෙවීම්), Apple සහ RevenueCat (iOS යෙදුම් තුළ මිලදී ගැනීම්).",
      ],
    },
    {
      heading: "Google AI භාවිතය",
      body: [
        "අපගේ පිටපත් කිරීම, පරිවර්තනය, සජීවී පරිවර්තක, පෙළ-කථන සහ ස්කෑන්-පෙළ විශේෂාංග ක්‍රියාත්මක වන්නේ තෙවන පාර්ශ්ව generative AI සේවාවක් වන Google Gemini මගිනි. ඒවා භාවිතා කරන විට ඔබ ඉදිරිපත් කරන ශ්‍රව්‍ය, පෙළ හෝ රූපය සැකසීම සඳහා Google වෙත යවනු ලබන අතර ප්‍රතිඵලය ඔබ වෙත ලැබේ. ජංගම යෙදුම ද මෙය ලියාපදිංචි වීමට පෙර ආරම්භක තිරයේදී ඔබට දන්වයි.",
        "Google මෙම අන්තර්ගතය සකසන්නේ එහි Gemini API නියමයන් යටතේය. අපි විශේෂාංගයට අවශ්‍ය දේ පමණක් යවන අතර ඔබගේ අන්තර්ගතය AI ආකෘති පුහුණු කිරීමට භාවිතා නොකරමු. Google AI මගින් සැකසීම ගැන ඔබට අපහසුතාවක් ඇති අන්තර්ගතය ඉදිරිපත් නොකරන්න. අන් අයගේ හඬ පටිගත කිරීමට ඔවුන්ගේ අවසරය අවශ්‍ය විය හැකිය.",
      ],
    },
    {
      heading: "දත්ත රඳවා තබා ගැනීම",
      body: [
        "ශ්‍රව්‍ය පටිගත කිරීම් තාවකාලිකව පමණක් සැකසෙන අතර ප්‍රතිඵලය සෑදූ පසු රඳවා නොගැනේ. පිටපත්, පරිවර්තන, ගිණුම් විස්තර සහ මිලදී ගැනීම් ඉතිහාසය ඔබ ඒවා මකන තුරු හෝ ගිණුම මකන තුරු තබා ගැනේ.",
        "ඔබ පිටපතක් මැකූ විට එය ඔබගේ පුස්තකාලයෙන් වහාම අතුරුදහන් වේ. එය වහාම මකා නොදමා මකා ඇති බව සලකුණු කෙරෙන බැවින්, ඔබ ගිණුම මකන තුරු එහි පිටපතක් අපගේ දත්ත සමුදායේ පැවතිය හැකිය. ඔබ ගිණුම මැකූ විට ඔබගේ ගිණුම් දත්ත, පිටපත් සහ ක්‍රෙඩිට් ඉතිහාසය ස්ථිරවම මැකෙන අතර, සංකේතිත උපස්ථවල ඉතිරි පිටපත් දින 30ක් ඇතුළත ඉවත් කෙරේ.",
        "ගිණුම්කරණ සහ බදු අවශ්‍යතා සඳහා ඔබ කළ ගෙවීම් වාර්තා ඔබගේ අනන්‍යතාව ඉවත් කර ගිණුම මැකීමෙන් පසුවත් තබා ගැනේ.",
      ],
    },
    {
      heading: "ඔබගේ අයිතිවාසිකම්",
      body: [
        "ඔබට ඕනෑම වේලාවක යෙදුමෙන් හෝ වෙබ් අඩවියෙන් ඔබගේ පිටපත් බැලීමට, සංස්කරණය කිරීමට සහ මැකීමට හැකිය.",
        "ජංගම යෙදුමෙන් (පැතිකඩ → ගිණුම මකන්න) හෝ අපට විද්‍යුත් තැපෑලක් එවීමෙන් ඕනෑම වේලාවක ඔබගේ ගිණුම සහ සියලු දත්ත මැකිය හැකිය. වැඩි විස්තර සඳහා helavoice.lk/account-delete බලන්න.",
      ],
    },
    {
      heading: "ආරක්ෂාව",
      body: [
        "සියලු දත්ත TLS මගින් සංකේතනය කර සම්ප්‍රේෂණය වේ. එක් එක් පරිශීලකයාට ප්‍රවේශ විය හැක්කේ තමන්ගේම අන්තර්ගතයට පමණි.",
      ],
    },
    {
      heading: "ළමුන්",
      body: [
        "මෙම සේවාව වයස 13ට අඩු ළමුන් සඳහා අදහස් නොකෙරෙන අතර ඔවුන්ගෙන් දැනුවත්ව පෞද්ගලික තොරතුරු එකතු නොකරමු.",
      ],
    },
    {
      heading: "ප්‍රතිපත්ති වෙනස්කම්",
      body: [
        "මෙම ප්‍රතිපත්තිය වරින් වර යාවත්කාලීන විය හැකිය. වැදගත් වෙනස්කම් යාවත්කාලීන දිනයක් සමඟ මෙම පිටුවේ ප්‍රකාශ කෙරේ.",
      ],
    },
    {
      heading: "සම්බන්ධ වන්න",
      body: [
        "පෞද්ගලිකත්ව ප්‍රශ්න හෝ දත්ත ඉල්ලීම් සඳහා hi@helavoice.lk වෙත ලියන්න.",
      ],
    },
  ],
};

export const privacyContent: Record<string, LegalDoc> = { en, si };
