import { MetadataRoute } from 'next';
import { getAllPosts } from '@/lib/blog';
import { defaultLocale, locales } from '@/lib/i18n/config';

export const dynamic = 'force-static';

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://helavoice.lk';

type SitemapEntry = MetadataRoute.Sitemap[number];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();

  const staticRoutes: Array<{
    path: string;
    priority: number;
    changeFrequency: SitemapEntry['changeFrequency'];
  }> = [
    { path: '',                    priority: 1.0, changeFrequency: 'daily'   },
    { path: '/subtitles',          priority: 0.9, changeFrequency: 'weekly'  },
    { path: '/singlish-to-sinhala', priority: 0.9, changeFrequency: 'weekly'  },
    { path: '/sinhala-voice-typing', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/sinhala-audio-to-text', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/english-to-sinhala',  priority: 0.9, changeFrequency: 'weekly'  },
    { path: '/sinhala-to-english',  priority: 0.9, changeFrequency: 'weekly'  },
    { path: '/sinhala-text-to-speech', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/sinhala-voice-clone', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/sinhala-scan-to-text', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/qr-code-generator',  priority: 0.9, changeFrequency: 'weekly'  },
    { path: '/consultancy',   priority: 0.7, changeFrequency: 'monthly' },
    { path: '/pricing',        priority: 0.9, changeFrequency: 'weekly'  },
    { path: '/reviews',        priority: 0.6, changeFrequency: 'monthly' },
    { path: '/blog',           priority: 0.8, changeFrequency: 'daily'   },
    { path: '/privacy',        priority: 0.3, changeFrequency: 'monthly' },
    { path: '/terms',          priority: 0.3, changeFrequency: 'monthly' },
    { path: '/refund-policy',  priority: 0.3, changeFrequency: 'monthly' },
    { path: '/developers',     priority: 0.6, changeFrequency: 'monthly' },
    { path: '/support',        priority: 0.5, changeFrequency: 'monthly' },
    { path: '/account-delete', priority: 0.3, changeFrequency: 'monthly' },
  ];

  const entries: MetadataRoute.Sitemap = [];

  for (const locale of locales) {
    const prefix = locale === 'en' ? '' : `/${locale}`;
    for (const { path, priority, changeFrequency } of staticRoutes) {
      entries.push({
        url: `${BASE_URL}${prefix}${path}`,
        lastModified: now,
        changeFrequency,
        priority,
      });
    }
  }

  const blogEntries = getAllPosts().map((post) => {
    const postLocale = post.language === 'si' ? 'si' : defaultLocale;
    const prefix = postLocale === defaultLocale ? '' : `/${postLocale}`;
    const postDate = new Date(post.date);
    const entry: SitemapEntry & { images?: Array<{ url: string; title?: string }> } = {
      url: `${BASE_URL}${prefix}/blog/${post.slug}`,
      lastModified: Number.isNaN(postDate.getTime()) ? now : postDate,
      changeFrequency: 'monthly' as SitemapEntry['changeFrequency'],
      priority: 0.7,
    };
    if (post.image) {
      (entry as Record<string, unknown>).images = [
        { url: `${BASE_URL}${post.image}`, title: post.title },
      ];
    }
    return entry;
  });

  entries.push(...blogEntries);

  return entries;
}
