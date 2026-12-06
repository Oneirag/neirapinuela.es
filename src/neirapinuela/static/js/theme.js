(function () {
    "use strict";

    var STORAGE_KEY = "theme";
    var MODE_STORAGE_KEY = "theme.mode";
    var EXPLICIT_KEY = "theme.explicit";
    var VALID_THEMES = ["light", "dark"];
    var VALID_MODES = ["auto", "light", "dark"];

    function getStoredTheme() {
        try {
            var t = localStorage.getItem(STORAGE_KEY);
            if (VALID_THEMES.indexOf(t) !== -1) {
                return t;
            }
        } catch (e) {
            // localStorage may be blocked; fall through
        }
        return null;
    }

    function getSystemTheme() {
        if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
            return "dark";
        }
        return "light";
    }

    function getStoredMode() {
        try {
            var mode = localStorage.getItem(MODE_STORAGE_KEY);
            if (VALID_MODES.indexOf(mode) !== -1) {
                return mode;
            }

            var oldTheme = getStoredTheme();
            if (localStorage.getItem(EXPLICIT_KEY) === "1" && oldTheme) {
                return oldTheme;
            }
        } catch (e) {
            // localStorage may be blocked; use the server-rendered preference
        }

        var serverMode = document.documentElement.dataset.themeMode;
        return VALID_MODES.indexOf(serverMode) !== -1 ? serverMode : "auto";
    }

    function applyMode(mode) {
        var theme = mode === "auto" ? getSystemTheme() : mode;
        document.documentElement.dataset.themeMode = mode;
        document.documentElement.dataset.theme = theme;
        var meta = document.querySelector('meta[name="color-scheme"]');
        if (!meta) {
            meta = document.createElement("meta");
            meta.setAttribute("name", "color-scheme");
            document.head.appendChild(meta);
        }
        meta.setAttribute("content", theme);
        return theme;
    }

    function currentMode() {
        var mode = document.documentElement.dataset.themeMode;
        return VALID_MODES.indexOf(mode) !== -1 ? mode : "auto";
    }

    function setThemeMode(mode) {
        if (VALID_MODES.indexOf(mode) === -1) {
            return;
        }
        var theme = applyMode(mode);
        try {
            localStorage.setItem(STORAGE_KEY, theme);
            localStorage.setItem(MODE_STORAGE_KEY, mode);
            if (mode !== "auto") {
                localStorage.setItem(EXPLICIT_KEY, "1");
            } else {
                localStorage.removeItem(EXPLICIT_KEY);
            }
        } catch (e) {
            // ignore
        }
        updateToggleIcon(mode);
    }

    function updateToggleIcon(mode) {
        var btn = document.getElementById("theme-toggle-btn");
        if (!btn) {
            return;
        }
        var icon = btn.querySelector("[data-theme-icon]");
        var label = btn.querySelector("[data-theme-label]");
        var nextMode;
        if (mode === "auto") {
            if (icon) {
                icon.innerHTML = SYSTEM_SVG;
            }
            nextMode = "light";
        } else if (mode === "dark") {
            if (icon) {
                icon.innerHTML = SUN_SVG;
            }
            if (label) {
                label.textContent = label.getAttribute("data-light-label") || "Light mode";
            }
            nextMode = "auto";
        } else {
            if (icon) {
                icon.innerHTML = MOON_SVG;
            }
            if (label) {
                label.textContent = label.getAttribute("data-dark-label") || "Dark mode";
            }
            nextMode = "dark";
        }
        var titleKey = "data-next-" + nextMode + "-title";
        var ariaKey = "data-next-" + nextMode + "-aria";
        btn.setAttribute("title", btn.getAttribute(titleKey) || "Change theme");
        btn.setAttribute("aria-label", btn.getAttribute(ariaKey) || "Change theme");
    }

    function toggleTheme() {
        var mode = currentMode();
        var next = mode === "auto" ? "light" : mode === "light" ? "dark" : "auto";
        setThemeMode(next);
        // Persist the selected mode in the server session as well.
        try {
            fetch("/set_theme/" + next, {
                method: "POST",
                credentials: "same-origin",
                headers: { "Accept": "application/json" }
            }).catch(function () { /* non-fatal */ });
        } catch (e) {
            // ignore
        }
    }

    function init() {
        var mode = getStoredMode();
        applyMode(mode);
        updateToggleIcon(mode);

        var btn = document.getElementById("theme-toggle-btn");
        if (btn) {
            btn.addEventListener("click", function (ev) {
                ev.preventDefault();
                toggleTheme();
            });
        }

        // Follow OS changes while automatic mode is selected.
        if (window.matchMedia) {
            var mq = window.matchMedia("(prefers-color-scheme: dark)");
            var listener = function (e) {
                if (currentMode() === "auto") {
                    applyMode("auto");
                    updateToggleIcon("auto");
                }
            };
            if (mq.addEventListener) {
                mq.addEventListener("change", listener);
            } else if (mq.addListener) {
                mq.addListener(listener);
            }
        }
    }

    var SYSTEM_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 21h8m-4-4v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    var SUN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66l1.41-1.41M4.93 19.07l1.41-1.41m0-11.32L4.93 4.93m14.14 14.14l-1.41-1.41M12 7a5 5 0 100 10 5 5 0 000-10z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var MOON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1111.21 3a7 7 0 009.79 9.79z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
