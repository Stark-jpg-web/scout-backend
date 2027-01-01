const catalog = [
  ['scout', 'Scout', 'Scout', 'Scout Developer', 'مطوّر Scout', '✦', 'unique'],
  [
    'scouts-family',
    'Scout’s Family',
    'عائلة Scout',
    'Personally welcomed into Scout’s family',
    'عضو مميز في عائلة Scout',
    '💛',
    'exclusive',
  ],
  [
    'early-bird',
    'Early Bird',
    'من الروّاد',
    'One of Scout’s Founding 50',
    'أحد روّاد Scout الخمسين',
    '🌅',
    'limited',
  ],
  [
    'admin',
    'Admin',
    'إدارة',
    'Scout Administrator',
    'إدارة Scout',
    '🛡️',
    'special',
  ],
  [
    'first-take',
    'First Take',
    'أول رأي',
    'Published your first review',
    'نشرت أول مراجعة',
    '🎬',
    'common',
  ],
  [
    'movie-buff',
    'Movie Buff',
    'عاشق الأفلام',
    'Rated 25 movies',
    'قيّمت ٢٥ فيلماً',
    '🍿',
    'uncommon',
  ],
  [
    'binge-watcher',
    'Binge Watcher',
    'متابع مسلسلات',
    'Rated 10 TV shows',
    'قيّمت ١٠ مسلسلات',
    '📺',
    'uncommon',
  ],
  [
    'critic',
    'Critic',
    'ناقد',
    'Published 25 reviews',
    'نشرت ٢٥ مراجعة',
    '✍️',
    'rare',
  ],
  [
    'collector',
    'Collector',
    'جامع الأعمال',
    'Saved 100 distinct titles',
    'حفظت ١٠٠ عمل مختلف',
    '🎟️',
    'rare',
  ],
  [
    'explorer',
    'Explorer',
    'مستكشف',
    'Rated titles from 10 genres',
    'قيّمت أعمالاً من ١٠ أنواع',
    '🧭',
    'rare',
  ],
  [
    'cinephile',
    'Cinephile',
    'شغوف بالسينما',
    'Rated 250 titles',
    'قيّمت ٢٥٠ عملاً',
    '🏆',
    'epic',
  ],
  [
    'veteran',
    'Scout Veteran',
    'عضو مخضرم',
    'One year on Scout',
    'عام من العضوية في Scout',
    '⭐',
    'legendary',
  ],
].map(([key, en, ar, descriptionEn, descriptionAr, icon, rarity]) => ({
  key,
  name: { en, ar },
  description: { en: descriptionEn, ar: descriptionAr },
  icon,
  rarity,
}));

const byKey = new Map(catalog.map((badge) => [badge.key, badge]));
const administrative = (role) => ['admin', 'owner'].includes(role);
function publicBadge(user) {
  const key = user?.equippedBadge;
  if (!key || !byKey.has(key)) return null;
  if (key === 'admin' && !administrative(user.role)) return null;
  const earned = user.badges?.find((item) => item.key === key);
  if (!earned && key !== 'admin') return null;
  return {
    ...byKey.get(key),
    editionNumber: earned?.editionNumber,
    awardedAt: earned?.awardedAt,
  };
}
module.exports = { catalog, byKey, publicBadge, administrative };
