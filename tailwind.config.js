/**
 * Neutral and accent shades the app uses. Each one is a CSS variable whose
 * fallback is Tailwind's own value, so Village Night renders the stock palette
 * and Village Day (src/styles/village-day.css) only has to set the variables.
 */
const THEMED = {
  zinc: {
    100: '244 244 245', 200: '228 228 231', 300: '212 212 216', 400: '161 161 170', 500: '113 113 122',
    600: '82 82 91', 700: '63 63 70', 800: '39 39 42', 900: '24 24 27', 950: '9 9 11',
  },
  red: {
    100: '254 226 226', 200: '254 202 202', 300: '252 165 165', 400: '248 113 113', 500: '239 68 68',
    700: '185 28 28', 900: '127 29 29', 950: '69 10 10',
  },
  amber: { 200: '253 230 138', 400: '251 191 36', 950: '69 26 3' },
  emerald: { 200: '167 243 208', 300: '110 231 183', 400: '52 211 153', 900: '6 78 59' },
  cyan: { 200: '165 243 252', 300: '103 232 249', 950: '8 51 68' },
  purple: { 300: '216 180 254' },
  fuchsia: { 300: '240 171 252' },
  orange: { 300: '253 186 116' },
};

const themedColor = (name, channels) => `rgb(var(--tw-${name}, ${channels}) / <alpha-value>)`;

const colors = { black: themedColor('black', '0 0 0') };
for (const [hue, shades] of Object.entries(THEMED)) {
  colors[hue] = {};
  for (const [shade, channels] of Object.entries(shades)) colors[hue][shade] = themedColor(`${hue}-${shade}`, channels);
}

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors,
      fontFamily: {
        // Same stacks as --font-display and --font-ui in src/styles/tokens.css.
        cinzel: ['"Cormorant Garamond"', '"Noto Serif SC"', '"Songti SC"', 'Georgia', 'serif'],
        sans: ['"Source Serif 4"', '"Noto Serif SC"', '"Songti SC"', 'Georgia', 'serif'],
      },
    },
  },
  plugins: [],
};
