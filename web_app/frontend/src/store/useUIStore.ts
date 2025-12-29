import { create } from 'zustand';

interface UIState {
  showTrails: boolean;
  showSpeed: boolean;
  darkMode: boolean;
  toggleTrails(): void;
  toggleSpeed(): void;
  toggleDarkMode(): void;
  initDarkMode(): void;
}

export const useUIStore = create<UIState>((set, get) => {
  const initDarkMode = () => {
    const saved = localStorage.getItem('darkMode');
    const isDark = saved === 'true';
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    set({ darkMode: isDark });
  };

  return {
    showTrails: true,
    showSpeed: true,
    darkMode: false,
    toggleTrails: () => set((state) => ({ showTrails: !state.showTrails })),
    toggleSpeed: () => set((state) => ({ showSpeed: !state.showSpeed })),
    toggleDarkMode: () => {
      set((state) => {
        const newDarkMode = !state.darkMode;
        if (newDarkMode) {
          document.documentElement.classList.add('dark');
          localStorage.setItem('darkMode', 'true');
        } else {
          document.documentElement.classList.remove('dark');
          localStorage.setItem('darkMode', 'false');
        }
        return { darkMode: newDarkMode };
      });
    },
    initDarkMode
  };
});

