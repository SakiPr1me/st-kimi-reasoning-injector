// Mobile ST temporarily fixes the root when the keyboard changes the viewport.
// Compare inline declarations only. Even clientWidth on a hidden card can force
// layout of the entire chat before ST clears position in its animation frame.
export function rootThemeChanged(root) {
    const snapshot = () => root.style.cssText.replace(/(^|;)\s*position\s*:[^;]*/gi, '$1').replace(/[;\s]+$/, '');
    let previous = snapshot();
    return () => {
        const next = snapshot();
        if (next === previous) return false;
        previous = next;
        return true;
    };
}
