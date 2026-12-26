/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // 視覺：白底淡灰地圖、海軍藍主色、金色點綴（參考「自主賞屋」風格）
        brand: { DEFAULT: '#1e2a3f', dark: '#131c2c', soft: '#eef0f4', line: '#cdd3dd' },
        gold: { DEFAULT: '#a8823a', light: '#d6b875', soft: '#f6efe0' },
        paper: '#f6f5f2',
        ink: { DEFAULT: '#1d2433', muted: '#6f7581', faint: '#a2a7b0' },
      },
      fontFamily: {
        sans: ['"Noto Sans TC"', '"PingFang TC"', '"Microsoft JhengHei"', 'system-ui', 'sans-serif'],
        serif: ['"Noto Serif TC"', '"Songti TC"', '"PMingLiU"', 'serif'],
      },
      boxShadow: { card: '0 4px 18px rgba(15, 23, 42, 0.08)', float: '0 10px 30px rgba(20, 28, 44, 0.14)' },
    },
  },
  plugins: [],
}
