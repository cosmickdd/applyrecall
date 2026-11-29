/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "#F3F5FA",
        foreground: "#0F172A",
        card: {
          DEFAULT: "#FFFFFF",
          foreground: "#0F172A",
        },
        muted: {
          DEFAULT: "#F3F6FC",
          foreground: "#64748B",
        },
        border: "#E6EBF4",
        brand: {
          blue: "#2142E7",
          deep: "#182FA5",
          light: "#EEF2FF",
          canvas: "#FFFFFF",
          surface: "#FFFFFF",
          soft: "#F3F5FA",
          subtle: "#EEF2F9",
        },
        ink: {
          primary: "#0F172A",
          secondary: "#475569",
          muted: "#64748B",
          disabled: "#94A3B8"
        },
        edge: {
          default: "#E6EBF4",
          strong: "#CBD5E1"
        },
        status: {
          success: "#15803D",
          warning: "#B45309",
          error: "#B91C1C",
          info: "#2142E7"
        }
      },
      borderRadius: {
        'sm': '10px',
        'btn': '14px',
        'card': '20px',
        'container': '24px'
      },
      boxShadow: {
        'subtle': '0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px -12px rgba(15, 23, 42, 0.08)',
        'hover': '0 4px 12px rgba(15, 23, 42, 0.06), 0 14px 30px -12px rgba(15, 23, 42, 0.12)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      }
    },
  },
  plugins: [],
}
