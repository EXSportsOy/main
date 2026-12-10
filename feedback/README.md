# Palauteosio (`/feedback/`)

Monikielinen palauteosio EXSports-sivustolle. Korvaa vanhan Google Forms ‑pohjaisen "report a bug" ‑ratkaisun. Palaute tallentuu **Firebase Firestoreen** (projekti `exsports-verkkosivut`, sijainti `europe-north1`) ja uudesta palautteesta lähtee **sähköposti-ilmoitus** Cloud Functionista. Toinen funktio **poistaa palautteen automaattisesti** 85 päivän iässä, jotta selosteen lupaus enintään 3 kuukauden säilytyksestä pitää. Toteutus on staattista HTML/CSS/JS:ää sivuston omalla tyylillä (`/styles.css`, Geist, Pine Mist) ja käyttää sivuston i18n-kielivalitsinta.

## Rakenne

```
feedback/
  index.html              Kielivalitsin (ohjaa /feedback/<kieli>/ — kuten /legal/)
  <kieli>/index.html      Palautesivu kullekin 15 kielelle (en, fi, sv, no, da, de,
                          nl, fr, es, it, pt, pl, et, lv, lt)
  feedback.css            Tyylit (rakentuu /styles.css-tokenien päälle)
  feedback-i18n.js        Kaikkien kielten tekstit yhdessä sanakirjassa
  feedback.js             Logiikka: i18n, näkymät, validointi, Firestore-tallennus
  feedback-config.js      Firebase-web-config + App Check -avain (julkisia)
  supabase/               Vanha toteutus; poistetaan, kun siirtymäaika päättyy
firebase/
  firebase.json, .firebaserc        Firebase CLI:n asetukset (aja komennot tässä kansiossa)
  firestore.rules                   Tietoturvasäännöt: selain saa vain luoda palautteen
  firestore.indexes.json            Indeksit (oletusindeksit riittävät)
  functions/                        Cloud Functionit: notifyFeedback (sähköposti-ilmoitus)
                                    ja purgeFeedback (vanhan palautteen poisto)
  migration/import-supabase.mjs     Kertaluonteinen siirto Supabasesta
```

## Käyttäjäpolku

1. **Verkkosivupalaute** tai **Sovelluspalaute**.
2. Sovelluspalaute → valitse **SurveyTools / Heda / Shodia** → **Nopea palaute** (vapaa teksti + tähtiarvio) tai **Bugiraportti** (otsikko, vakavuus, toistamisvaiheet, odotettu/tapahtui, ympäristö).
3. Onnistumisnäkymä.

Ei-englanninkielisillä sivuilla näkyy konekäännösilmoitus (englanti on virallinen versio) — sama linja kuin sivuston muilla käännetyillä sivuilla.

## Käyttöönotto

Vaatii Firebase CLI:n (`npm i -g firebase-tools`) ja kirjautumisen (`firebase login`). Projekti on Blaze-tasolla, koska Cloud Functions ja Secret Manager vaativat sen; aseta projektille budjettihälytys.

### 1. Web-sovellus ja avaimet
Firebase Console → **Project settings → Your apps → Web** → kopioi `apiKey`, `authDomain`, `projectId` ja `appId` tiedostoon `feedback/feedback-config.js`. Web-config on tarkoitettu julkiseksi; **älä** lisää palvelutilin avaimia. Rajaa API-avain Google Cloud Consolessa (APIs & Services → Credentials) HTTP-viittaajiin `https://www.exsports.fi/*`.

### 2. Säännöt ja indeksit
```bash
cd firebase
firebase deploy --only firestore:rules,firestore:indexes
```

### 3. Sähköposti-ilmoitukset (Proton Mail SMTP)
Funktio lähettää postin Proton Mailin SMTP submission -ominaisuudella (vaatii Proton for Business -tason).

1. Proton: **Settings → IMAP/SMTP → SMTP submission → Generate token** osoitteelle `info@exsports.fi`.
2. Tallenna token Secret Manageriin ja julkaise funktio:
   ```bash
   cd firebase
   firebase functions:secrets:set SMTP_PASSWORD
   firebase deploy --only functions
   ```
   `SMTP_USERNAME`, `NOTIFY_EMAIL_TO` ja `NOTIFY_EMAIL_FROM` ovat tiedostossa `firebase/functions/.env` (kaikki `info@exsports.fi`); muuta niitä siellä (useampi vastaanottaja pilkulla eroteltuna).
3. Testaa: lähetä palaute sivulta ja tarkista, että viesti saapuu. Virheet näkyvät Firebase Console → Functions → Logs.

### 4. Palautteen automaattinen poisto
Tietosuojaseloste (`legal/site-privacy.html`) ja lomakkeen ilmoitus lupaavat, että palaute poistetaan viimeistään 3 kuukauden kuluttua lähetyksestä. Funktio `purgeFeedback` (`firebase/functions/index.js`, logiikka `retention.js`) pitää lupauksen.

Miten poisto toimii:

- Cloud Scheduler käynnistää funktion joka yö klo 03.30 Suomen aikaa. Epäonnistunut ajo yritetään uudelleen 3 kertaa.
- Funktio käy läpi koko `feedback`-kokoelman ja poistaa dokumentit, joiden lähetyksestä on vähintään 85 päivää (`RETENTION_DAYS`). Lyhin 3 kalenterikuukauden jakso on 89 päivää, joten dokumentti poistuu 85–86 päivän iässä ja varaa jää kolmelle peräkkäiselle epäonnistuneelle yölle.
- Lähetysaika on kenttä `created_at`. Jos kenttä puuttuu, on väärää tyyppiä tai sitä on siirretty käsin myöhemmäksi, funktio käyttää Firestoren omaa dokumentin luontiaikaa. Mikään dokumentti ei siis jää poiston ulkopuolelle.
- Poisto koskee kaikkia dokumentteja käsittelytilasta (`status`) riippumatta, myös Supabasesta tuotuja rivejä. Tuodut rivit vanhenevat alkuperäisen lähetysaikansa mukaan.
- Funktio lukee dokumenteista vain tunnisteen ja `created_at`-kentän. Palautteen sisältöä se ei lue eikä kirjaa lokiin. Lokiin tulee rivi `purge-feedback done` ja luvut `scanned` ja `deleted`.
- Funktio ja ajastus ovat alueella `europe-west1` (Belgia), koska Cloud Scheduler ei ole saatavilla alueella `europe-north1`. Tietokanta pysyy alueella `europe-north1`.

Firestoren TTL-käytäntöä ei käytetä. Se vaatisi jokaiseen dokumenttiin erillisen vanhenemiskentän, ilman kenttää jäänyt dokumentti ei poistuisi koskaan, eikä Google takaa TTL-poistolle aikarajaa (tyypillisesti 24 tunnin sisällä).

Käyttöönotto:

1. Julkaise funktio. Ensimmäisellä kerralla CLI voi pyytää luvan ottaa Cloud Scheduler API käyttöön ja kysyä konttikuvien siivouskäytäntöä uudelle alueelle `europe-west1`. Hyväksy molemmat (siivous 1 päivä riittää).
   ```bash
   cd firebase
   firebase deploy --only functions:purgeFeedback
   ```
2. Huomaa ennen ensimmäistä ajoa: se poistaa heti ja pysyvästi kaiken yli 85 päivää vanhan palautteen, myös Supabasesta tuodun. Käsittele sitä ennen palaute, jonka vielä tarvitset.
3. Käynnistä ajo kerran käsin ja tarkista tulos lokista. Vaihtoehtoisesti Google Cloud Console → **Cloud Scheduler** → `firebase-schedule-purgeFeedback-europe-west1` → **Force run**.
   ```bash
   gcloud scheduler jobs run firebase-schedule-purgeFeedback-europe-west1 --location=europe-west1 --project=exsports-verkkosivut
   firebase functions:log --only purgeFeedback
   ```
   Onnistunut ajo kirjaa rivin `purge-feedback done`. Jos lokissa on `PERMISSION_DENIED`, funktion palvelutililtä (oletuksena `<projektinumero>-compute@developer.gserviceaccount.com`) puuttuu Firestore-oikeus. Lisää sille rooli **Cloud Datastore User** (Google Cloud Console → IAM) ja aja uudelleen.
4. Tarkista Firebase Console → **Firestore Database → Disaster recovery**. Jos point-in-time recovery on päällä, poistettu data on palautettavissa vielä 7 päivää. Ajastetut varmuuskopiot säilyttävät poistetut dokumentit oman säilytysaikansa verran, joten pidä se lyhyenä tai varmuuskopiot pois päältä.
5. Suositus: lisää Google Cloud Consolessa lokipohjainen hälytys tekstille `purge-feedback failed`, jotta epäonnistunut poisto ei jää huomaamatta.

Mitä funktio ei poista:

- **Sähköposti-ilmoitukset.** Jokaisesta palautteesta on kopio Proton-postilaatikossa (`NOTIFY_EMAIL_TO`). Poista yli 3 kuukautta vanhat ilmoitukset käsin tai tee Protoniin sääntö, joka siirtää `[Feedback]`-alkuiset viestit omaan kansioonsa, ja tyhjennä kansio säännöllisesti. Sama koskee viestiketjuja, joissa palautteeseen on vastattu.
- **Vanha Supabase-kanta ja vientitiedostot.** Vanhan toteutuksen taulu ja siirtoa varten tehdyt paikalliset vientitiedostot (`firebase/migration/*.json`) pitää poistaa erikseen.

Säilytysajan muuttaminen: muuta vakio `RETENTION_DAYS` tiedostossa `firebase/functions/retention.js`, päivitä seloste ja lomakkeen ilmoitus vastaamaan sitä ja julkaise funktio uudelleen. Testi `retention.test.js` kaatuu, jos arvo ei mahdu 3 kuukauteen.

### 5. App Check (suositeltu)
Firebase Console → **App Check** → rekisteröi web-sovellus **reCAPTCHA Enterprise** -tarjoajalla ja kopioi site key kenttään `APP_CHECK_SITE_KEY`. Pidä Firestore ensin valvontatilassa (*Monitor*) ja ota pakotus (*Enforce*) käyttöön, kun mittarit näyttävät oikeiden lähetysten läpäisevän tarkistuksen. Pakotuksen voi perua konsolista ilman koodimuutosta.

### 6. Vanhan datan siirto
Katso ohjeet tiedoston `firebase/migration/import-supabase.mjs` alusta. Siirto on toistettavissa: dokumentin ID on Supabasen uuid, olemassa olevat dokumentit ohitetaan, ja siirretyistä riveistä ei lähde sähköpostia (`source: "supabase-import"`). Vientitiedostoa (sisältää sähköpostiosoitteita) ei lisätä repoon.

### 7. Vanhat report-bug-sivut
Kaikki 17 vanhaa `report-bug.html`-sivua (`legal/<kieli>/`, `heda/legal/`, `surveytools/legal/`) ohjaavat automaattisesti uuteen osioon oikealla sovelluksella ja buginäkymällä esivalittuna. Sivut on merkitty `noindex`, joten hakukoneet siirtyvät uuteen osioon.

### 8. Sivukartta
`node tools/generate-sitemap.mjs` repon juuressa päivittää sivukartan, myös palautesivujen kaikki kieliversiot. Vanhat `noindex`-uudelleenohjaukset jätetään pois.

## Palautteiden käsittely
Firebase Console → **Firestore Database → feedback**. Käsittelyn tila päivitetään kenttään `status` (`new` / `in_progress` / `resolved` / `wontfix`). Konsoli ohittaa tietoturvasäännöt; selaimesta palautteita ei voi lukea eikä muokata. Palaute poistuu automaattisesti 85 päivän iässä tilasta riippumatta (ks. käyttöönoton kohta 4), joten käsittele se sitä ennen.

## Lokalisointi
Kaikki lomakkeen käännettävät tekstit ovat `feedback-i18n.js`-sanakirjassa. Muokkaa sanakirjaa ja aja repon juuressa `node tools/render-feedback.mjs`, jotta myös HTML-sivujen alkuperäinen sisältö, paikkamerkkitekstit ja saavutettavuusnimet päivittyvät. Selain käyttää samaa sanakirjaa. Käännösilmoitus näkyy muissa kielissä kuin englannissa. Sivujen rakenne on yhteinen, mutta sisältö ja etusivulinkit ovat kielikohtaisia.

## Tietomalli (`feedback`-kokoelma)
`category` (website / program_general / program_bug), `app` (website / surveytools / heda / shodia), `lang`, `message`, `rating`, `email`, bugikentät (`bug_title`, `severity`, `steps`, `expected`, `actual`, `environment`), `page_url`, `user_agent`, `status` (käsittelyn seurantaan) ja `created_at` (palvelimen aikaleima). Tyhjiä valinnaisia kenttiä ei tallenneta. Supabasesta siirretyissä dokumenteissa on lisäksi `source: "supabase-import"`. Kenttien sallitut arvot ja enimmäispituudet on määritelty tiedostossa `firebase/firestore.rules`.

## Kustannukset
Palautemäärillä kaikki pysyy Firestoren ja Cloud Functionsin ilmaiskiintiöiden sisällä; funktion konttikuvan tallennus voi maksaa muutaman sentin kuukaudessa. Poiston ajastus on yksi Cloud Scheduler -työ, ja laskutustilin kolme ensimmäistä työtä ovat maksuttomia. Firestore ei tauota projektia käyttämättömyyden vuoksi. Sähköposti lähtee omasta Proton-postista.

## Testit
Palautetoiminnon regressiotestit (`.github/workflows/feedback-tests.yml`) ajetaan palautekoodin muutoksista, onnistuneen GitHub Pages -julkaisun jälkeen sekä päivittäin klo 06:17 UTC. Selaintestit tarkistavat lomakkeen toiminnan ja lähetyssisällöt, sääntötestit ja automaattisen poiston testi ajetaan Firestore-emulaattorissa ja tuotantotesti varmistaa, että julkaistu config on kunnossa ja että tuotanto hylkää luvun ja virheelliset lähetykset. Katso ajokomennot ja testauksen rajat tiedostosta [tests/feedback/README.md](../tests/feedback/README.md).

## Roskapostisuoja
Piilotettu hunajapurkkikenttä (botit täyttävät → hylätään hiljaa), tietoturvasäännöt (vain tunnetut kentät ja pituusrajat) sekä App Check.
