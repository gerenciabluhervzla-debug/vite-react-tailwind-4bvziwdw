export default {
  darkMode: 'class',
  content: ["./src/**/*.{html,js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Red Hat Display"', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['"Commissioner"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"Red Hat Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        bluher: {
          navy: '#003366',
          navyDeep: '#001E40',
          sky: '#006398',
          skyBright: '#0284C7',
          canvas: '#F8F9FF',
          surfaceLow: '#EFF4FF',
          surface: '#E5EEFF',
          surfaceHigh: '#DCE9FF',
          outline: '#C3C6D1',
          ink: '#0B1C30',
          inkMuted: '#43474F',
          darkCanvas: '#031427',
          darkSurface: '#0B1C30',
          darkCard: '#102034',
          darkElevated: '#1B2B3F',
          darkOutline: '#26364A',
        },
      },
      boxShadow: {
        card: '0 1px 3px rgba(11, 28, 48, 0.06)',
        'card-hover': '0 4px 12px rgba(11, 28, 48, 0.08)',
      },
    },
  },
  plugins: [],
};
