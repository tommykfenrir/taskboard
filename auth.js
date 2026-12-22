import { api, setToken } from "../api.js";
import { icons } from "../icons.js";
import { escapeHtml, state, showToast } from "../state.js";

export function renderAuthView(root, mode = "login", { onSuccess, navigate }) {
  const isRegister = mode === "register";

  root.innerHTML = `
    <div class="auth-page">
      <div class="auth-shell">
        <div class="auth-brand">
          <span class="brand-mark">${icons.logo(20)}</span>
          <span>TaskBoard</span>
        </div>

        <div class="auth-card">
          <h1 class="auth-title">${isRegister ? "Create your account" : "Log in to continue"}</h1>
          <p class="auth-subtitle">
            ${isRegister ? "Start organizing projects with boards, lists, and cards." : "Manage your boards, drag cards across lists, and ship faster."}
          </p>

          <div class="auth-error" id="auth-error" style="display:none"></div>

          <form id="auth-form" novalidate>
            ${
              isRegister
                ? `
              <div class="field">
                <label for="auth-name">Full Name</label>
                <input class="input" id="auth-name" name="name" type="text" placeholder="Alex Morgan" required autocomplete="name" />
              </div>`
                : ""
            }
            <div class="field">
              <label for="auth-email">Email</label>
              <input class="input" id="auth-email" name="email" type="email" placeholder="you@example.com" required autocomplete="email" />
            </div>
            <div class="field">
              <label for="auth-password">Password</label>
              <input class="input" id="auth-password" name="password" type="password" placeholder="${isRegister ? "At least 6 characters" : "Enter your password"}" required autocomplete="${isRegister ? "new-password" : "current-password"}" />
            </div>
            <button type="submit" class="btn btn-primary btn-block" id="auth-submit">
              ${isRegister ? "Create account" : "Log in"}
            </button>
          </form>

          ${
            !isRegister
              ? `
            <div class="auth-divider">OR</div>
            <div class="auth-demo-box">
              <p>Want to explore right away? Try the preloaded demo workspace.</p>
              <button type="button" class="btn btn-secondary btn-sm btn-block" id="demo-login-btn">
                Use Demo Account (demo@trello.local)
              </button>
            </div>`
              : ""
          }

          <div class="auth-switch">
            ${
              isRegister
                ? `Already have an account? <a href="#/login">Log in</a>`
                : `New to TaskBoard? <a href="#/register">Create an account</a>`
            }
          </div>
        </div>

        <div class="auth-features">
          <span>Boards & Lists</span>
          <span>•</span>
          <span>Drag & Drop</span>
          <span>•</span>
          <span>Search & Filters</span>
          <span>•</span>
          <span>Persistent Storage</span>
        </div>
      </div>
    </div>
  `;

  const form = root.querySelector("#auth-form");
  const errorBox = root.querySelector("#auth-error");
  const submitBtn = root.querySelector("#auth-submit");

  const showError = (msg) => {
    errorBox.textContent = msg;
    errorBox.style.display = "block";
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorBox.style.display = "none";
    const email = form.email.value.trim();
    const password = form.password.value;
    const name = isRegister ? form.name.value.trim() : "";

    if (isRegister && name.length < 2) {
      return showError("Please enter your name (at least 2 characters).");
    }
    if (!email) {
      return showError("Please enter your email address.");
    }
    if (password.length < 6 && isRegister) {
      return showError("Password must be at least 6 characters.");
    }

    submitBtn.disabled = true;
    submitBtn.textContent = isRegister ? "Creating account..." : "Logging in...";
    try {
      const res = isRegister
        ? await api.register(name, email, password)
        : await api.login(email, password);
      setToken(res.token);
      state.user = res.user;
      showToast(isRegister ? `Welcome, ${res.user.name}!` : `Welcome back, ${res.user.name}!`, "success");
      onSuccess();
    } catch (err) {
      showError(err.message || "Authentication failed");
      submitBtn.disabled = false;
      submitBtn.textContent = isRegister ? "Create account" : "Log in";
    }
  });

  const demoBtn = root.querySelector("#demo-login-btn");
  if (demoBtn) {
    demoBtn.addEventListener("click", async () => {
      demoBtn.disabled = true;
      demoBtn.textContent = "Signing in to demo...";
      errorBox.style.display = "none";
      try {
        const res = await api.login("demo@trello.local", "demo1234");
        setToken(res.token);
        state.user = res.user;
        showToast("Signed in to demo workspace!", "success");
        onSuccess();
      } catch (err) {
        showError(err.message || "Could not sign in to demo account");
        demoBtn.disabled = false;
        demoBtn.textContent = "Use Demo Account (demo@trello.local)";
      }
    });
  }
}

export function renderNavbar({ onLogout, navigate, boardMode = false, extraLeft = "" }) {
  const user = state.user;
  return `
    <header class="navbar ${boardMode ? "navbar-board" : ""}">
      <div class="navbar-left">
        <a href="#/boards" class="brand" data-nav-boards>
          <span class="brand-mark">${icons.logo(15)}</span>
          <span>TaskBoard</span>
        </a>
        ${extraLeft}
      </div>
      <div class="navbar-right">
        ${
          user
            ? `
          <div class="user-chip" title="${escapeHtml(user.email)}">
            <span class="avatar" style="background:${escapeHtml(user.avatar_color || "#0c66e4")}">
              ${escapeHtml(
                user.name
                  .trim()
                  .split(/\s+/)
                  .map((p) => p[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase()
              )}
            </span>
            <span class="user-name">${escapeHtml(user.name)}</span>
          </div>
          <button class="btn ${boardMode ? "btn-glass" : "btn-ghost"} btn-sm" id="logout-btn" title="Log out">
            ${icons.logout(15)}
            <span class="hide-xs">Log out</span>
          </button>`
            : ""
        }
      </div>
    </header>
  `;
}
