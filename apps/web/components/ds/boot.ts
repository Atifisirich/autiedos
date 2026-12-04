/** Theme storage key and the inline <head> script that applies a stored theme before the first paint (server-safe module). */
export const THEME_KEY = 'ds_theme';
export const THEME_BOOT = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;
