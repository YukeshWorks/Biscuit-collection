'use strict';
// Turns a picture into an image prompt, a caption and hashtags, on the phone with no internet.
// What's in the picture comes from the on-device recognition model (MainActivity.describe);
// colours, light and layout are measured here; the wording is put together from hand-written parts.
const Ideas = (() => {
  const STYLES = {
    anime: { name: 'Anime', look: 'Detailed anime illustration', finish: 'clean ink lines, soft cel shading, painted background', colors: 'deep navy, electric cyan and orchid pink', tags: ['animeart', 'animeaesthetic', 'illustration'] },
    pixel: { name: 'Pixel art', look: '16-bit pixel art', finish: 'crisp square pixels, limited palette, light dithering', colors: 'midnight blue, teal and warm orange', tags: ['pixelart', 'pixelartist', '16bit'] },
    neon: { name: 'Neon', look: 'Retro neon poster art', finish: 'glowing edges, light haze, fine film grain', colors: 'black, hot magenta and cyan', tags: ['neonart', 'synthwave', 'retrowave'] },
    watercolour: { name: 'Watercolour', look: 'Loose watercolour painting', finish: 'visible paper texture, soft bleeding edges, small splashes of paint', colors: 'dusty blue, sage and peach', tags: ['watercolor', 'watercolorart', 'painting'] },
    minimal: { name: 'Minimal', look: 'Minimal flat poster design', finish: 'a few large simple shapes, no outlines, lots of empty space', colors: 'charcoal, coral and pale sand', tags: ['minimalart', 'posterdesign', 'graphicdesign'] },
    vintage: { name: 'Vintage print', look: 'Mid-century screen print travel poster', finish: 'three ink layers, slightly misaligned print, worn paper', colors: 'forest green, mustard and brick red', tags: ['vintageposter', 'screenprint', 'retrodesign'] },
    photo: { name: 'Realistic photo', look: 'Realistic editorial photograph', finish: '35mm lens, shallow depth of field, natural texture', colors: 'natural tones with one strong accent', tags: ['photography', 'visualart', 'cinematic'] },
  };
  const MOODS = {
    calm: { name: 'Calm', light: 'Soft, even light just after sunset', lines: ['No rush. Just this.', 'Slow down and stay a minute.', 'Quiet is a colour too.', 'A small pause in a loud day.'] },
    dreamy: { name: 'Dreamy', light: 'Hazy backlight with drifting particles in the air', lines: ['Somewhere between asleep and awake.', 'I saw this one with my eyes closed.', 'Half memory, half made up.', 'If this place existed, I’d move in.'] },
    bold: { name: 'Bold', light: 'Hard side light and strong contrast', lines: ['Loud on purpose.', 'Made to be seen from across the street.', 'No small version of this one.', 'Turn it up.'] },
    dark: { name: 'Dark', light: 'Low key lighting, one small light source, deep shadows', lines: ['Keep one light on.', 'The quiet part of the story.', 'Not everything needs daylight.', 'Look a little longer. It’s in there.'] },
    happy: { name: 'Happy', light: 'Bright morning sun and clean colour', lines: ['This one made me smile, so here it is.', 'Good days look like this.', 'Take some of this sunshine with you.', 'Made with too much tea and a good playlist.'] },
    nostalgic: { name: 'Nostalgic', light: 'Warm, low golden light with long shadows', lines: ['It feels like a summer I almost remember.', 'For everyone who misses a place.', 'Some evenings stay with you.', 'Like finding an old photo in a coat pocket.'] },
  };
  // First match wins, so the more specific subjects come first.
  const TOPICS = [
    [/\b(sale|offer|discount|launch|opening|shop|store|product|price)/i, { details: ['confetti frozen in mid-air', 'a bold circular shape behind it', 'a clean shadow underneath'], tags: ['newdrop', 'smallbusiness', 'shopsmall'], ask: ['Tell me which one you’d pick.', 'Send this to someone who needs it.'] }],
    [/\b(diwali|pongal|christmas|eid|holi|onam|new year|festival|birthday|wedding|party|celebrat)/i, { details: ['small sparks in the air', 'flower petals across the ground', 'a string of lights overhead'], tags: ['celebration', 'festivevibes', 'festivalart'], ask: ['Who are you celebrating with?', 'Tag someone you’d share this day with.'] }],
    [/\b(food|coffee|tea|cake|biryani|dosa|pizza|burger|chocolate|biscuit|cookie|bread|restaurant|cafe)/i, { details: ['a curl of steam', 'scattered crumbs and a folded cloth', 'one item just out of focus'], tags: ['foodart', 'foodillustration', 'foodie'], ask: ['What would you order with it?', 'Hungry yet?'] }],
    [/\b(space|galaxy|planet|star|stars|moon|astronaut|cosmic|universe|night)/i, { details: ['a thin crescent moon', 'one shooting star', 'a tiny figure looking up'], tags: ['nightsky', 'spaceart', 'stargazing'], ask: ['What would you wish for?', 'Where do you go to see the stars?'] }],
    [/\b(sea|ocean|beach|wave|waves|underwater|fish|whale|jellyfish|island|boat)/i, { details: ['foam breaking at the edge', 'small fish catching the light', 'a lighthouse far away'], tags: ['oceanart', 'seascape', 'underthesea'], ask: ['Sea or mountains?', 'Which beach does this remind you of?'] }],
    [/\b(city|street|train|metro|car|bike|building|rain|tokyo|chennai|mumbai)/i, { details: ['lights reflected in puddles', 'overhead wires crossing the sky', 'one lit window'], tags: ['cityscape', 'urbanart', 'streetscene'], ask: ['Which city does this feel like?', 'What’s playing in your headphones here?'] }],
    [/\b(cat|dog|bird|lion|tiger|elephant|horse|rabbit|fox|wolf|dragon|animal|creature|pet)/i, { details: ['a curious look toward the viewer', 'wind moving through the scene', 'tiny glowing insects'], tags: ['animalart', 'creaturedesign', 'characterart'], ask: ['What should we name them?', 'Tag someone who’d adopt this one.'] }],
    [/\b(forest|tree|mountain|hill|flower|garden|river|nature|sunset|sunrise|sky|cloud|leaf)/i, { details: ['mist between the trees', 'wildflowers close to the viewer', 'birds crossing the sky'], tags: ['natureart', 'landscapeart', 'scenery'], ask: ['Would you walk here?', 'Sunrise or sunset?'] }],
    [/\b(music|song|guitar|piano|band|concert|dance|singer|dj|album)/i, { details: ['sound waves turned into ribbons of colour', 'hands raised at the edge of the frame', 'dust in the spotlight'], tags: ['musicart', 'gigposter', 'albumart'], ask: ['What song fits this?', 'Drop a track for this one.'] }],
    [/\b(girl|boy|woman|man|portrait|face|warrior|samurai|knight|queen|king|hero|character)/i, { details: ['hair and cloth caught by the wind', 'a strong clear silhouette', 'one object that hints at their story'], tags: ['characterdesign', 'portraitart', 'characterart'], ask: ['What’s their story?', 'Friend or enemy?'] }],
  ];
  const OTHER = { details: ['one unexpected small detail', 'layers in front and behind for depth', 'a gentle glow around the subject'], tags: ['originalart', 'artistsoninstagram', 'creativeprocess'], ask: ['What do you see first?', 'What would you call this one?'] };
  const OPENERS = [(s) => `${s}.`, (s) => `New piece: ${s}.`, (s) => `Today’s work: ${s}.`, (s) => `${s}, finished at last.`];

  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const clean = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/[.!,;:]+$/, '');
  const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const topicOf = (subject) => (TOPICS.find(([re]) => re.test(subject)) || [0, OTHER])[1];

  return {
    STYLES,
    MOODS,
    // look: from read(); labels, madeAs, place: from the recognition model; subject: what the person typed, used word for word.
    prompt({ subject, labels = [], madeAs, place, look, style, mood }) {
      const s = STYLES[style];
      const typed = clean(subject);
      const seen = labels.filter((l) => !`${typed} ${place || ''}`.toLowerCase().includes(l.toLowerCase())); // no "rain, in the rain"
      const what = typed || (seen.length ? seen.shift() : 'the main subject of the reference image');
      return [
        `${s ? s.look : madeAs || 'Detailed image'} of ${what}${seen.length ? `, with ${list(seen)}` : ''}${place ? `, ${place}` : ''}`,
        look.layout,
        mood === 'match' ? look.light : MOODS[mood].light,
        s ? `Finish: ${s.finish}` : '',
        `Colours: ${look.colors}`,
        `${look.shape}. High detail, clean edges, no text, no watermark`,
      ].filter(Boolean).join('. ') + '.';
    },
    caption({ subject, labels = [], look, mood }) {
      const m = MOODS[mood === 'match' ? look.mood : mood];
      const first = clean(subject) ? `${pick(OPENERS)(upper(clean(subject)))}\n\n` : '';
      return `${first}${pick(m.lines)}\n\n${pick(topicOf(`${subject} ${labels.join(' ')}`).ask)}`;
    },
    hashtags({ subject, labels = [], style }) {
      const words = `${clean(subject)} ${labels.join(' ')}`.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
      const skip = new Set(['the', 'and', 'for', 'our', 'his', 'her', 'its', 'new', 'full', 'big', 'has', 'are', 'who', 'out', 'off', 'with', 'from', 'that', 'this', 'under', 'over', 'into', 'near', 'very', 'some', 'their', 'your', 'about']);
      const own = words.filter((w) => !skip.has(w)).slice(0, 5);
      return [...new Set([...own, ...topicOf(`${subject} ${labels.join(' ')}`).tags, ...(STYLES[style] || { tags: [] }).tags, 'biscuitart', 'digitalart', 'posterart'])].slice(0, 12).map((t) => `#${t}`).join(' ');
    },
    // Measures colours, light and layout from the picture itself.
    read(img) {
      const N = 32;
      const c = document.createElement('canvas');
      c.width = c.height = N;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, N, N);
      const d = g.getImageData(0, 0, N, N).data;
      const names = {};
      const grey = [];
      let red = 0;
      let blue = 0;
      let colour = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [r, gr, b] = [d[i], d[i + 1], d[i + 2]];
        const n = colorName(r, gr, b);
        names[n] = (names[n] || 0) + 1;
        grey.push(0.3 * r + 0.59 * gr + 0.11 * b);
        red += r;
        blue += b;
        colour += Math.max(r, gr, b) - Math.min(r, gr, b);
      }
      const px = N * N;
      const mean = grey.reduce((a, b) => a + b) / px;
      const spread = Math.sqrt(grey.reduce((a, b) => a + (b - mean) ** 2, 0) / px);
      const warm = (red - blue) / px;
      colour /= px;
      // Where the detail sits: edges pull the centre of attention towards themselves.
      let sum = 1e-6;
      let cx = 0;
      let cy = 0;
      for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) {
        const e = (Math.abs(grey[y * N + x] - grey[y * N + x + 1]) + Math.abs(grey[y * N + x] - grey[(y + 1) * N + x])) ** 2;
        sum += e;
        cx += e * x;
        cy += e * y;
      }
      cx = cx / sum / (N - 2);
      cy = cy / sum / (N - 2);
      const flat = sum < 5;
      const side = flat ? '' : cx < 0.4 ? 'left' : cx > 0.6 ? 'right' : '';
      const level = flat ? '' : cy < 0.4 ? 'upper' : cy > 0.6 ? 'lower' : '';
      const where = side || level ? `Main interest in the ${[level, side].filter(Boolean).join(' ')} part of the frame, open space opposite` : 'Main interest in the centre of the frame';
      const mood = mean < 70 ? 'dark' : colour > 90 && mean > 120 ? 'happy' : spread > 75 ? 'bold' : warm > 25 ? 'nostalgic' : warm < -20 ? 'dreamy' : 'calm';
      const ratio = img.naturalWidth / img.naturalHeight;
      const [shape] = [['Vertical 9:16', 0.5625], ['Vertical 2:3', 0.667], ['Vertical 4:5', 0.8], ['Square 1:1', 1], ['Horizontal 4:3', 1.333], ['Horizontal 16:9', 1.778]]
        .sort((a, b) => Math.abs(Math.log(a[1] / ratio)) - Math.abs(Math.log(b[1] / ratio)))[0];
      const top = Object.keys(names).sort((a, b) => names[b] - names[a]).filter((n, i) => i === 0 || names[n] > px * 0.04).slice(0, 4);
      return {
        colors: list(top),
        light: `${mean < 70 ? 'Low, dark lighting' : mean > 175 ? 'Bright, airy lighting' : 'Medium lighting'} with ${spread > 65 ? 'strong' : spread < 30 ? 'very soft' : 'gentle'} contrast and a ${warm > 15 ? 'warm' : warm < -15 ? 'cool' : 'neutral'} tone`,
        layout: where,
        shape,
        mood,
      };
    },
  };

  function list(words) {
    return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0];
  }
  function colorName(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 45) return 'near black';
    if (max - min < 28) return max > 215 ? 'white' : max > 120 ? 'soft grey' : 'charcoal';
    const h = (max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4) * 60;
    const name = [[18, 'red'], [45, 'orange'], [68, 'yellow'], [160, 'green'], [200, 'teal'], [255, 'blue'], [290, 'purple'], [340, 'pink'], [361, 'red']].find(([to]) => h < to)[1];
    return `${max < 120 ? 'dark ' : min > 150 ? 'pale ' : ''}${name}`;
  }
})();
