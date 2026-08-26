import type { MetadataRoute } from 'next';

const siteUrl = 'https://slax.studio';
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return [{
    url: siteUrl,
    lastModified: new Date(),
    changeFrequency: 'monthly',
    priority: 1,
  }];
}
