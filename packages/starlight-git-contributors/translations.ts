export const labelKey = "starlightGitContributors.ariaLabel";

type Translation = Record<typeof labelKey, string>;

function label(value: string): Translation {
	return { [labelKey]: value };
}

// Match Starlight's built-in UI languages and keep the original regional keys.
export const translations = {
	ar: label("المساهمون في الصفحة"),
	ca: label("Col·laboradors de la pàgina"),
	cs: label("Přispěvatelé stránky"),
	da: label("Bidragydere til siden"),
	de: label("Mitwirkende dieser Seite"),
	el: label("Συνεισφέροντες στη σελίδα"),
	en: label("Page contributors"),
	es: label("Colaboradores de la página"),
	fa: label("مشارکت‌کنندگان این صفحه"),
	fi: label("Sivun tekijät"),
	fr: label("Contributeurs de la page"),
	gl: label("Colaboradores da páxina"),
	he: label("תורמים לדף"),
	hi: label("इस पेज के योगदानकर्ता"),
	hu: label("Az oldal közreműködői"),
	id: label("Kontributor halaman"),
	is: label("Þátttakendur í gerð síðunnar"),
	it: label("Collaboratori della pagina"),
	ja: label("ページの貢献者"),
	ko: label("페이지 기여자"),
	lv: label("Lapas līdzautori"),
	mk: label("Соработници на страницата"),
	nb: label("Bidragsytere til siden"),
	nl: label("Bijdragers aan deze pagina"),
	pl: label("Współtwórcy strony"),
	pt: label("Colaboradores da página"),
	"pt-BR": label("Contribuidores da página"),
	ro: label("Contribuitorii paginii"),
	ru: label("Авторы страницы"),
	sk: label("Prispievatelia stránky"),
	sv: label("Medverkande på sidan"),
	tg: label("Саҳмгузорони саҳифа"),
	th: label("ผู้ร่วมเขียนหน้านี้"),
	tr: label("Sayfaya katkıda bulunanlar"),
	uk: label("Автори сторінки"),
	vi: label("Người đóng góp cho trang"),
	zh: label("此页面的贡献者"),
	"zh-CN": label("此页面的贡献者"),
	"zh-TW": label("此頁面的貢獻者"),
};

const byLanguage: Record<string, Translation> = translations;

// Sites using e.g. fr-CA may have no separate fr resource in i18next.
export function fallbackLabel(lang: string): string {
	const base = lang.split("-")[0]?.toLowerCase() ?? "";
	return (
		byLanguage[lang]?.[labelKey] ??
		byLanguage[base]?.[labelKey] ??
		translations.en[labelKey]
	);
}
