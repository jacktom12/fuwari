import type {
	ExpressiveCodeConfig,
	LicenseConfig,
	NavBarConfig,
	ProfileConfig,
	SiteConfig,
} from "./types/config";
import { LinkPreset } from "./types/config";

export const siteConfig: SiteConfig = {
	title: "wen",
	subtitle: "blog",
	lang: "zh_CN", // Language code, e.g. 'en', 'zh_CN', 'ja', etc.
	themeColor: {
		hue: 285, // Default hue for the theme color, from 0 to 360. e.g. red: 0, teal: 200, cyan: 250, pink: 345
		fixed: false, // Hide the theme color picker for visitors
	},
	banner: {
		enable: true,
		src: "/banner.webp", // Relative to the /src directory. Relative to the /public directory if it starts with '/'
		position: "center", // Equivalent to object-position, only supports 'top', 'center', 'bottom'. 'center' by default
		credit: {
			enable: true, // Display the credit text of the banner image
			text: "wallhaven.cc / Artix", // Credit text to be displayed
			url: "https://wallhaven.cc/w/6l7d6q", // (Optional) URL link to the original artwork or artist's page
		},
	},
	toc: {
		enable: true, // Display the table of contents on the right side of the post
		depth: 2, // Maximum heading depth to show in the table, from 1 to 3
		showConditions: {
			startsWith: ["/posts/"], // Matches pages starting with these paths
			equalsTo: [], // Matches these paths exactly
		},
	},
	favicon: [
		// Leave this array empty to use the default favicon
		// {
		//   src: '/favicon/icon.png',    // Path of the favicon, relative to the /public directory
		//   theme: 'light',              // (Optional) Either 'light' or 'dark', set only if you have different favicons for light and dark mode
		//   sizes: '32x32',              // (Optional) Size of the favicon, set only if you have favicons of different sizes
		// }
	],
};

export const navBarConfig: NavBarConfig = {
	links: [
		LinkPreset.Home,
		LinkPreset.Archive,
		{
			name: "标记",
			url: "/marks/",
		},
		{
			name: "说说",
			url: "/notes/",
		},
	],
};

export const profileConfig: ProfileConfig = {
	avatar: "assets/images/avatar.jpg", // Relative to the /src directory. Relative to the /public directory if it starts with '/'
	name: "wen",
	bio: "日头照好人，也照歹人！",
	links: [
		{
			name: "marks",
			icon: "fa:bookmark-o", // Visit https://icones.js.org/ for icon codes
			// You will need to install the corresponding icon set if it's not already included
			// `pnpm add @iconify-json/<icon-set-name>`
			url: "https://marks.199105.xyz",
		},
		{
			name: "xxx",
			icon: "fa6-brands:reddit-alien",
			url: "https://xxx.199105.xyz/",
		},
		{
			name: "电影札记",
			icon: "fa:envira",
			url: "https://film.199105.xyz",
		},
		{
			name: "歌单",
			icon: "fa6-brands:itunes-note",
			url: "https://music.199105.xyz",
		},
		{
			name: "短链",
			icon: "fa:chain",
			url: "https://see.199105.xyz/",
		},
		{
			name: "说说",
			icon: "fa:comment-o",
			url: "https://note.199105.xyz/",
		},
		{
			name: "B站",
			icon: "fa6-brands:bilibili",
			url: "https://space.bilibili.com/13683010",
		},
		{
			name: "GitHub",
			icon: "fa6-brands:github",
			url: "https://github.com/jacktom12",
		},
		{
			name: "X",
			icon: "fa6-brands:x-twitter",
			url: "https://x.com/funfungogo12",
		},
	],
};

export const licenseConfig: LicenseConfig = {
	enable: true,
	name: "CC BY-NC-SA 4.0",
	url: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
};

export const expressiveCodeConfig: ExpressiveCodeConfig = {
	// Note: Some styles (such as background color) are being overridden, see the astro.config.mjs file.
	// Please select a dark theme, as this blog theme currently only supports dark background color
	theme: "github-dark",
};

