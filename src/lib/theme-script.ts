// Kept apart from lib/theme (a client module) so the root layout, a server component, can inline it.
export const THEME_KEY = "theme";

// Runs in <head> before the page paints, so night mode never flashes white.
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;

