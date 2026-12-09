import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacidad de comisiones · CRMVLC",
  description: "Información sobre el domicilio y las coordenadas bancarias facilitadas para la gestión de comisiones.",
  robots: { index: false, follow: true },
};

const contact = <a href="mailto:info@vivilecanarie.com">info@vivilecanarie.com</a>;
const aepd = <a href="https://www.aepd.es/">Agencia Española de Protección de Datos</a>;
const cloud = <a href="https://www.cloudflare.com/cloudflare-customer-dpa/">Cloudflare Data Processing Addendum</a>;
const controller = "Canary 360 & Comunication SL · NIF B56378318 · Avenida Las Americas 8, Local 396E, Arona, Santa Cruz de Tenerife";

export default function CommissionsPrivacyPage() {
  return <div className="public-legal"><main className="legal-page">
    <Link className="legal-back" href="/login">CRMVLC</Link>
    <article lang="es" data-i18n-lock="es">
      <p className="eyebrow">Privacidad · Comisiones · v1</p>
      <h1>Datos de domicilio y pago de comisiones</h1>
      <h2>Responsable</h2><p>{controller}. Contacto: {contact}.</p>
      <h2>Datos, finalidad y base jurídica</h2>
      <p>Tratamos el domicilio, el titular de la cuenta y el IBAN, junto con el estado de su comprobación, para administrar la relación de colaboración y pagar las comisiones que correspondan. La base es la ejecución del acuerdo de colaboración (art. 6.1.b del RGPD) cuando esos datos sean necesarios. Las obligaciones contables o fiscales aplicables se gestionan por separado conforme al art. 6.1.c del RGPD. Completar estos datos no es necesario para entrar en el CRM; si faltan las coordenadas no podremos efectuar el abono por transferencia hasta disponer de ellas.</p>
      <h2>Acceso y destinatarios</h2>
      <p>En el CRM estos datos están cifrados y el acceso está limitado a la persona titular del perfil y al Super Admin autorizado. No aparecen en la credencial. Podemos facilitar al banco los datos imprescindibles para ejecutar el pago y a las autoridades competentes solo cuando exista una obligación legal. Para la infraestructura usamos Cloudflare como encargado; las transferencias fuera del EEE, en su caso, se rigen por las garantías del acuerdo aplicable, descritas en el {cloud}. Puede pedir información sobre las garantías a través del contacto anterior.</p>
      <h2>Conservación</h2><p>Los datos se conservan hasta que termine la colaboración y se haya liquidado la última comisión, salvo una obligación legal de conservación. Después se eliminan del CRM activo. Las copias cifradas de recuperación pueden permanecer hasta el fin de su ciclo de caducidad.</p>
      <h2>Derechos</h2><p>Puede solicitar acceso, rectificación, supresión, limitación y portabilidad cuando procedan, escribiendo a {contact}, y presentar una reclamación ante la {aepd}. No se adoptan decisiones exclusivamente automatizadas con estos datos.</p>
    </article>
    <details lang="it" data-i18n-lock="it"><summary>Italiano · Dati di residenza e commissioni</summary>
      <h2>Titolare</h2><p>{controller}. Contatto: {contact}.</p>
      <h2>Dati, finalità e base giuridica</h2><p>Trattiamo residenza, intestatario e IBAN, insieme allo stato del controllo, per amministrare il rapporto e versare le commissioni spettanti. Per i dati necessari all’accordo di collaborazione, la base è la sua esecuzione (art. 6.1.b del GDPR). Gli eventuali obblighi contabili o fiscali sono gestiti separatamente (art. 6.1.c). Non occorre compilare la sezione per accedere al CRM; senza coordinate bancarie non è possibile erogare le commissioni tramite bonifico.</p>
      <h2>Accesso e destinatari</h2><p>I dati sono cifrati e, nel CRM, sono accessibili al titolare del profilo e al Super Admin autorizzato. Non sono riportati sul tesserino. Trasmettiamo le coordinate necessarie alla banca per disporre il pagamento e alle autorità competenti quando richiesto dalla legge. Il fornitore dell’infrastruttura è Cloudflare. Eventuali trasferimenti fuori dal SEE sono soggetti alle garanzie dell’accordo applicabile, illustrate nel {cloud}, su cui si può chiedere informazioni al contatto indicato.</p>
      <h2>Conservazione</h2><p>Conserviamo i dati fino alla fine della collaborazione e al saldo dell’ultima commissione, salvo obblighi di legge. In seguito vengono rimossi dal CRM attivo; copie di ripristino cifrate possono rimanere fino alla scadenza del ciclo di conservazione.</p>
      <h2>Diritti</h2><p>Puoi chiedere accesso, rettifica, cancellazione, limitazione e portabilità, ove applicabili, scrivendo a {contact}, e presentare un reclamo alla {aepd}. Non prendiamo decisioni esclusivamente automatizzate usando questi dati.</p>
    </details>
    <details lang="en" data-i18n-lock="en"><summary>English · Home address and commission payments</summary>
      <h2>Controller</h2><p>{controller}. Contact: {contact}.</p>
      <h2>Data, purpose and legal basis</h2><p>We use your home address, account holder name, IBAN and check status to administer the collaboration and pay commissions due. For data needed to perform your collaboration agreement, the basis is Article 6(1)(b) GDPR. Applicable accounting and tax duties are handled separately under Article 6(1)(c). You can sign in without filling in these details, but bank transfers cannot be arranged until bank details are available.</p>
      <h2>Access and recipients</h2><p>In the CRM, the data are encrypted and available only to the profile owner and the authorized Super Admin. They are not shown on your badge. We share necessary payment details with the bank for the transfer, and with competent authorities when required by law. Cloudflare provides the hosting infrastructure; any transfers outside the EEA are subject to safeguards in the applicable agreement, as described in the {cloud}. Ask the contact above for information on the safeguards.</p>
      <h2>Retention</h2><p>We keep the data until the collaboration ends and the last commission is settled, unless retention is required by law. After that, they are removed from the active CRM. Encrypted recovery copies may remain until their retention cycle expires.</p>
      <h2>Your rights</h2><p>Where applicable, you can request access, rectification, erasure, restriction or portability at {contact}, and file a complaint with the {aepd}. These data are not used to make solely automated decisions.</p>
    </details>
  </main></div>;
}
