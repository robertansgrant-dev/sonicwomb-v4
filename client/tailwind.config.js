/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        cyan: {
          400: '#00ffff',
        },
        magenta: '#ff00ff',
        lime: '#00ff00',
      },
      backdropBlur: {
        xs: '2px',
      },
    },
  },
  plugins: [],
};
