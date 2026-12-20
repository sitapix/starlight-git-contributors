declare namespace StarlightApp {
	type StarlightGitContributorsI18n =
		typeof import("./translations").translations.en;
	interface I18n extends StarlightGitContributorsI18n {}
}
