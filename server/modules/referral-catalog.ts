/**
 * Curated, locally stored directory of legitimate places where audiences discover websites.
 * No network calls are made to these sites; the user opens them and submits manually.
 * `topics` are matched against the site's extracted keywords; '*' means generally relevant.
 */
export type ReferralCategory =
  | 'search_engine_tools'
  | 'community'
  | 'directory'
  | 'listing'
  | 'forum'
  | 'guest_article'
  | 'resource_page'
  | 'gaming'
  | 'editorial';

export interface CatalogEntry {
  name: string;
  url: string;
  category: ReferralCategory;
  topics: string[];
  instructions: string;
  message: 'listing' | 'community' | 'pitch' | 'product' | 'resource' | 'none';
}

const T = {
  tech: ['software', 'saas', 'app', 'apps', 'tool', 'tools', 'platform', 'developer', 'developers', 'api', 'code', 'coding', 'startup', 'ai', 'automation', 'data', 'cloud', 'web', 'open source', 'productivity', 'analytics', 'dashboard', 'plugin', 'extension'],
  gaming: ['game', 'games', 'gaming', 'gamer', 'gamers', 'indie game', 'play', 'player', 'players', 'multiplayer', 'rpg', 'esports', 'steam', 'console', 'puzzle', 'arcade', 'mod', 'mods'],
  food: ['food', 'recipe', 'recipes', 'restaurant', 'cooking', 'cuisine', 'curry', 'spice', 'spices', 'dish', 'dishes', 'menu', 'chef', 'kitchen', 'baking', 'vegan', 'vegetarian', 'meal', 'meals', 'dining', 'cafe', 'delivery'],
  ecommerce: ['shop', 'store', 'buy', 'product', 'products', 'fashion', 'clothing', 'jewelry', 'handmade', 'beauty', 'skincare', 'home decor', 'gift', 'gifts', 'collection', 'sale', 'price', 'order'],
  business: ['marketing', 'agency', 'business', 'b2b', 'consulting', 'services', 'branding', 'seo', 'growth', 'strategy', 'sales', 'brand', 'brands', 'advertising', 'social media', 'content', 'design agency'],
  design: ['design', 'designer', 'ui', 'ux', 'portfolio', 'illustration', 'photography', 'creative', 'art', 'typography', 'branding'],
  travel: ['travel', 'hotel', 'hotels', 'tour', 'tours', 'trip', 'destination', 'holiday', 'vacation', 'booking', 'resort', 'adventure'],
  local: ['near', 'local', 'city', 'location', 'visit', 'store', 'restaurant', 'clinic', 'salon', 'shop', 'office', 'address', 'hours'],
  education: ['course', 'courses', 'learn', 'learning', 'tutorial', 'tutorials', 'education', 'training', 'teacher', 'students', 'school', 'guide', 'lesson'],
  health: ['health', 'fitness', 'wellness', 'nutrition', 'yoga', 'workout', 'diet', 'mental health', 'sleep'],
  writing: ['blog', 'article', 'articles', 'news', 'story', 'stories', 'writing', 'newsletter', 'insights', 'opinion'],
};

export const CATALOG: CatalogEntry[] = [
  // Search engine tools — legitimate ways to get pages discovered and indexed
  { name: 'Google Search Console — submit sitemap', url: 'https://search.google.com/search-console', category: 'search_engine_tools', topics: ['*'], message: 'none', instructions: 'Verify ownership of the domain, open Sitemaps, and submit your sitemap.xml. Use URL Inspection → Request indexing for new or updated campaign pages.' },
  { name: 'Bing Webmaster Tools — submit sitemap', url: 'https://www.bing.com/webmasters', category: 'search_engine_tools', topics: ['*'], message: 'none', instructions: 'Import your site from Search Console or verify it, then submit your sitemap. Bing also powers several other search engines and AI assistants.' },
  { name: 'IndexNow (Bing, Yandex, Seznam, Naver)', url: 'https://www.indexnow.org', category: 'search_engine_tools', topics: ['*'], message: 'none', instructions: 'Optional: host an IndexNow key file on your site and notify participating search engines when campaign pages change. Many CMS plugins support this.' },

  // Local / business listings
  { name: 'Google Business Profile', url: 'https://www.google.com/business/', category: 'listing', topics: [...T.local, ...T.food, 'service', 'services'], message: 'listing', instructions: 'Claim or create your profile, add accurate hours, categories and photos, and set your website URL. Only for businesses with a physical location or service area.' },
  { name: 'Bing Places for Business', url: 'https://www.bingplaces.com', category: 'listing', topics: [...T.local, ...T.food], message: 'listing', instructions: 'Import from Google Business Profile or add your business manually; verify and add your website URL.' },
  { name: 'Apple Business Connect', url: 'https://businessconnect.apple.com', category: 'listing', topics: [...T.local, ...T.food], message: 'listing', instructions: 'Claim your place card for Apple Maps and add your website link.' },
  { name: 'Yelp for Business', url: 'https://business.yelp.com', category: 'listing', topics: [...T.local, ...T.food], message: 'listing', instructions: 'Claim your business page and add your website. Never solicit or incentivise reviews.' },
  { name: 'Tripadvisor (owners)', url: 'https://www.tripadvisor.com/Owners', category: 'listing', topics: [...T.travel, ...T.food], message: 'listing', instructions: 'Claim your restaurant, hotel or attraction listing and add your website and photos.' },
  { name: 'Zomato (restaurant partners)', url: 'https://www.zomato.com/partner-with-us', category: 'listing', topics: T.food, message: 'listing', instructions: 'For restaurants in supported countries: claim your listing and keep the menu and website link up to date.' },
  { name: 'Justdial (free listing)', url: 'https://www.justdial.com/Free-Listing', category: 'listing', topics: [...T.local, 'india', 'mumbai', 'delhi', 'bangalore', 'pune', 'chennai', 'hyderabad'], message: 'listing', instructions: 'For Indian businesses: add a free listing with accurate category, address and website.' },
  { name: 'Google Merchant Center (free product listings)', url: 'https://www.google.com/retail/', category: 'listing', topics: T.ecommerce, message: 'none', instructions: 'Upload a product feed to appear in free Shopping listings. Product data must match your pages exactly.' },
  { name: 'Microsoft Merchant Center', url: 'https://about.ads.microsoft.com/en/solutions/retail/merchant-center', category: 'listing', topics: T.ecommerce, message: 'none', instructions: 'Import your Google Merchant Center feed for Bing Shopping visibility.' },

  // Directories
  { name: 'Product Hunt', url: 'https://www.producthunt.com', category: 'directory', topics: T.tech, message: 'product', instructions: 'Launch a product (not a blog post). Prepare a tagline, gallery images, a maker comment, and launch on a weekday. Do not ask for upvotes.' },
  { name: 'AlternativeTo', url: 'https://alternativeto.net', category: 'directory', topics: T.tech, message: 'listing', instructions: 'Suggest your application, list the products it is an alternative to, and add an accurate description.' },
  { name: 'SaaSHub', url: 'https://www.saashub.com', category: 'directory', topics: T.tech, message: 'listing', instructions: 'Submit your software product with category, description and alternatives.' },
  { name: 'G2', url: 'https://www.g2.com/products/new', category: 'directory', topics: [...T.tech, 'b2b'], message: 'listing', instructions: 'Create a free product profile. Ask real customers for honest reviews — never fake or incentivised reviews.' },
  { name: 'Capterra (vendors)', url: 'https://www.capterra.com/vendors/sign-up', category: 'directory', topics: [...T.tech, 'b2b'], message: 'listing', instructions: 'Free basic software listing with screenshots and pricing information.' },
  { name: 'BetaList', url: 'https://betalist.com/submit', category: 'directory', topics: [...T.tech, 'startup', 'beta', 'launch'], message: 'product', instructions: 'For pre-launch or newly launched startups: submit with a clear one-line pitch.' },
  { name: 'Clutch', url: 'https://clutch.co/get-listed', category: 'directory', topics: T.business, message: 'listing', instructions: 'Agencies and B2B service firms: create a free profile with services, portfolio and verified client reviews.' },
  { name: 'GoodFirms', url: 'https://www.goodfirms.co/get-listed', category: 'directory', topics: [...T.business, ...T.tech], message: 'listing', instructions: 'Service providers and software vendors: free listing with portfolio items.' },
  { name: 'Crunchbase', url: 'https://www.crunchbase.com/add-new', category: 'directory', topics: [...T.tech, 'startup', 'company', 'funding', 'founder'], message: 'listing', instructions: 'Create or claim your company profile and add your website and social links.' },
  { name: 'Behance', url: 'https://www.behance.net', category: 'directory', topics: T.design, message: 'none', instructions: 'Publish case studies of your work and link to your website in the project and profile.' },
  { name: 'Dribbble', url: 'https://dribbble.com', category: 'directory', topics: T.design, message: 'none', instructions: 'Share shots of real work; add your website in your profile.' },
  { name: 'Awwwards (site submission)', url: 'https://www.awwwards.com/submit/', category: 'directory', topics: [...T.design, 'web design', 'website'], message: 'none', instructions: 'Paid submission for well-designed websites; judged by a jury. Only worthwhile for design-led sites.' },

  // Communities
  { name: 'Hacker News — Show HN', url: 'https://news.ycombinator.com/showhn.html', category: 'community', topics: [...T.tech, 'open source', 'programming'], message: 'community', instructions: 'Read the Show HN guidelines. Share something people can try, write a plain first comment explaining what you built and why, and respond to feedback. No vote solicitation.' },
  { name: 'Indie Hackers', url: 'https://www.indiehackers.com', category: 'community', topics: [...T.tech, 'startup', 'founder', 'bootstrapped', 'side project', 'business'], message: 'community', instructions: 'Share genuine lessons, numbers and stories in the relevant group; link to your page where helpful.' },
  { name: 'DEV Community', url: 'https://dev.to', category: 'community', topics: ['developer', 'developers', 'code', 'coding', 'programming', 'javascript', 'python', 'api', 'open source', 'web'], message: 'community', instructions: 'Publish a technical article (you may set a canonical URL to your original post) and tag it accurately.' },
  { name: 'Hashnode', url: 'https://hashnode.com', category: 'community', topics: ['developer', 'developers', 'code', 'coding', 'programming', 'api', 'web'], message: 'community', instructions: 'Cross-post developer articles with a canonical URL to your site.' },
  { name: 'Reddit — find relevant communities', url: 'https://www.reddit.com/subreddits/search', category: 'community', topics: ['*'], message: 'community', instructions: 'Search for communities about your topic, read their rules (many ban self-promotion), participate genuinely first, and only share links where allowed. Use the Reddit drafts in the Social workspace.' },
  { name: 'Quora Spaces', url: 'https://www.quora.com/spaces', category: 'community', topics: ['*'], message: 'community', instructions: 'Follow and contribute to Spaces on your topic; answer questions fully and link only when it adds value.' },
  { name: 'LinkedIn Groups', url: 'https://www.linkedin.com/groups/', category: 'community', topics: [...T.business, ...T.tech, 'b2b', 'professional', 'career'], message: 'community', instructions: 'Join active groups in your industry and share useful insights; follow each group’s posting rules.' },
  { name: 'Pinterest boards', url: 'https://www.pinterest.com/business/create/', category: 'community', topics: [...T.food, ...T.ecommerce, ...T.design, ...T.travel, 'diy', 'home', 'wedding', 'craft'], message: 'none', instructions: 'Create a free business account, claim your website, and pin campaign pages to relevant boards (drafts are in the Social workspace).' },
  { name: 'Flipboard', url: 'https://flipboard.com', category: 'community', topics: T.writing, message: 'none', instructions: 'Create a magazine around your topic and flip your articles alongside other high-quality sources.' },

  // Gaming
  { name: 'itch.io', url: 'https://itch.io/developers', category: 'gaming', topics: T.gaming, message: 'product', instructions: 'Publish a game page (free or paid), add screenshots/trailer and link to your website.' },
  { name: 'IndieDB', url: 'https://www.indiedb.com', category: 'gaming', topics: T.gaming, message: 'product', instructions: 'Create a game profile and post development updates/articles linking to your site.' },
  { name: 'Game Jolt', url: 'https://gamejolt.com', category: 'gaming', topics: T.gaming, message: 'product', instructions: 'Upload your game and share devlogs with the community.' },
  { name: 'TIGSource Forums (DevLogs)', url: 'https://forums.tigsource.com', category: 'gaming', topics: T.gaming, message: 'community', instructions: 'Start a DevLog thread for your game and update it regularly with real progress.' },
  { name: 'Steamworks (store page & community hub)', url: 'https://partner.steamgames.com', category: 'gaming', topics: [...T.gaming, 'steam', 'pc game'], message: 'none', instructions: 'If your game is on Steam, link your website from the store page and post announcements to the community hub.' },
  { name: 'Newgrounds', url: 'https://www.newgrounds.com', category: 'gaming', topics: [...T.gaming, 'animation', 'flash', 'browser game'], message: 'product', instructions: 'Upload browser games or animations and engage with the community.' },

  // Guest articles / PR
  { name: 'Medium (republish with canonical)', url: 'https://medium.com', category: 'guest_article', topics: T.writing.concat(['*']), message: 'none', instructions: 'Import your article with Medium’s import tool (sets a canonical link to your original) and submit to relevant publications.' },
  { name: 'Substack Notes', url: 'https://substack.com', category: 'guest_article', topics: T.writing, message: 'none', instructions: 'Share notes and recommend related publications; consider a newsletter swap with writers in your niche.' },
  { name: 'Qwoted (expert sources for journalists)', url: 'https://www.qwoted.com', category: 'editorial', topics: [...T.business, ...T.tech, ...T.health, 'expert', 'finance'], message: 'pitch', instructions: 'Respond to journalist requests where you have genuine expertise; publications may cite and link to your site.' },
  { name: 'Featured.com (expert Q&A)', url: 'https://featured.com', category: 'editorial', topics: ['*'], message: 'pitch', instructions: 'Answer expert questions in your field; published answers often include a link.' },
  { name: 'SourceBottle', url: 'https://www.sourcebottle.com', category: 'editorial', topics: ['*'], message: 'pitch', instructions: 'Subscribe to media call-outs relevant to your industry and respond with useful, accurate quotes.' },
];
