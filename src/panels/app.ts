// The panel of the app (/app): every signed-in user has their own data; the accounts page is for administrators.
import { AccountWidget, AppAuthentication, PanelsRenderHook, discoverPages, EditProfile, EmailAuthentication, discoverResources, discoverWidgets, Panel, SecurityKeyAuthentication } from '@navette-js/panels';
import { Color } from '@navette-js/support';
import { Select } from '@navette-js/forms';
import { db } from '../database.ts';
import { appMailer } from '../mail.ts';
import { authAside, authFooter, authIcon, FonteLogin } from '../auth.ts';
// Navette's notifications written in English in its code, put in French.
import '../notificationsFr.ts';
import { notificationStore } from '../aiAccess.ts';
import { FonteRegister } from '../register.ts';
import { users } from '../users.ts';

// Every select uses Navette's JavaScript select (styled list, search where enabled) instead of the browser's dropdown.
Select.configureUsing((select) => select.native(false));

// Changes at each start, so phones fetch the new styles.
const ASSET_VERSION = Date.now().toString(36);


export default Panel.make()
    .id('app')
    .path('app')
    .key(process.env.APP_KEY!)
    .appUrl(process.env.APP_URL ?? null)
    .brandName(process.env.APP_NAME ?? 'Navette')
    // Logo of the menu: the weight plate and the name (scripts/make-icons.py draws it, with the app icons).
    .brandLogo('/icons/logo.svg')
    .darkModeBrandLogo('/icons/logo-dark.svg')
    .brandLogoHeight('1.75rem')
    .setColors({ primary: Color.Blue })
    .login(FonteLogin)
    .registration(FonteRegister)
    .passwordReset()
    // A new account confirms its email address before using the app (link sent by email).
    // SKIP_EMAIL_VERIFICATION=1 makes it not required (test servers with no SMTP): accounts work right after sign-up.
    .emailVerification(undefined, process.env.SKIP_EMAIL_VERIFICATION !== '1')
    // Profile page in the full layout (sections, with the navigation).
    .profile(EditProfile, false)
    // Two-factor authentication, set up by each user on their profile: an authenticator app (with recovery codes), a code by email or a security key.
    .multiFactorAuthentication([AppAuthentication.make().recoverable(), EmailAuthentication.make(), SecurityKeyAuthentication.make()])
    .mailer(appMailer())
    // Bell of notifications: requests for the AI (administrators), AI granted (the account).
    .databaseNotifications(notificationStore)
    // Sign-in pages in two columns: the brand panel on the left, Navette's form on the right (src/auth.ts).
    .simplePageMaxContentWidth('md')
    .renderHook(PanelsRenderHook.SIMPLE_LAYOUT_START, authAside)
    .renderHook(PanelsRenderHook.SIMPLE_PAGE_START, authIcon)
    .renderHook(PanelsRenderHook.SIMPLE_LAYOUT_END, authFooter)
    // Avatar: the initial on the app's color, drawn locally (no external avatar service).
    .defaultAvatarProvider((_record, name) => {
        const initial = (name.trim()[0] ?? '?').toUpperCase().replace(/[<>&"']/g, '');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#2563eb"/><text x="32" y="42" text-anchor="middle" font-family="system-ui,sans-serif" font-size="30" font-weight="500" fill="#ffffff">${initial}</text></svg>`;
        return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    })
    // Installable on the phone's home screen, full screen, with its icon.
    .renderHook(PanelsRenderHook.HEAD_END, () => [
        '<link rel="manifest" href="/manifest.webmanifest">',
        '<meta name="theme-color" content="#2563eb">',
        '<meta name="mobile-web-app-capable" content="yes">',
        '<meta name="apple-mobile-web-app-capable" content="yes">',
        '<meta name="apple-mobile-web-app-title" content="Fonte">',
        '<meta name="apple-mobile-web-app-status-bar-style" content="default">',
        '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">',
        '<link rel="icon" type="image/png" href="/icons/favicon-32.png">',
        `<link rel="stylesheet" href="/css/mobile.css?v=${ASSET_VERSION}">`,
    ].join(''))
    // Offline workout, install help and rest notifications (service worker and helpers).
    .renderHook(PanelsRenderHook.BODY_END, () => `<script src="/app.js?v=${ASSET_VERSION}" defer></script>`)
    .globalSearchKeyBindings(['command+k', 'ctrl+k'])
    .navigationGroups(['Entraînement', 'Nutrition', 'Bibliothèque', 'Réglages'])
    // No topbar: the logo, search, notifications and user menu are in the sidebar.
    .topbar(false)
    .sidebarCollapsibleOnDesktop()
    // Resources, pages and widgets are discovered from these folders: `npx navette make:resource` adds files there.
    .resources(await discoverResources(new URL('../app/resources/', import.meta.url)))
    .pages(await discoverPages(new URL('../app/pages/', import.meta.url)))
    .widgets(await discoverWidgets(new URL('../app/widgets/', import.meta.url)))
    .auth(users)
    // Public app: anyone can create an account; each account only sees its own data (see src/context.ts).
    .canAccess(() => true);
