/** Runs before first paint: ?anim=off switches all motion off for this tab, ?anim=on brings it back. */
export const animSwitchScript = `try{var a=new URLSearchParams(location.search).get("anim");if(a)sessionStorage.setItem("anim",a);if(sessionStorage.getItem("anim")==="off")document.documentElement.setAttribute("data-anim-off","")}catch(e){}`;
