/** Sentences for the training of the second small model, in French and Spanish. The slots are those of `made-up-de.ts`. */
export const FR: readonly string[] = `
J'habite à {T}.
j'habite à {T} depuis {n} ans
Nous avons déménagé de {T} à {T} en {d}.
Je viens de {T}.
Je suis né à {T} et j'ai grandi à {T}.
Ville : {T}
Lieu de naissance : {T}
{s}, {z} {T}
{z} {T}, {C}
Le train pour {T} avait {n} minutes de retard.
Le magasin de {T} est fermé.
Pouvez-vous livrer à {T} ?
{P} de {T} a appelé le {d}.
{T} est une ville en {R}.
{T}, le {d}
{T}
Notre dépôt se trouve à {T}.
Je vis en {C}.
Pays : {C}
Livrez-vous aussi en {C} ?
Ma famille vit en {C}.
Nous partons en {C} le {d}.
La marchandise vient de {C}.
{T}, {C}
{C}
Il a quitté {C} en {d}.
Région : {R}
Mes parents habitent en {R}.
Nous passons nos vacances en {R}.
{T} en {R}
Je travaille chez {O}.
Entreprise : {O}
Employeur : {O}
Client : {O}
{O} n'a pas payé la facture.
{P}, {O}
{P} de {O} a appelé.
Le contrat avec {O} se termine le {d}.
Je suis assuré chez {O}.
{O}, {s}, {z} {T}
Elle étudie à {O}.
Je suis {J}.
Je travaille comme {J}.
Profession : {J}
Métier : {J}
Poste : {J}
Mon mari est {J}, je suis {J}.
Elle est {J} à {T}.
{P}, {J}
{P}, {J} chez {O}
{P} est {J} chez {O}.
Mon père était {J}.
Il est devenu {J}.
Le repas était bon.
La nuit était calme.
Le tour est joué.
L'agent ne répond pas.
Le client veut son argent.
Le livreur n'a pas sonné.
L'imprimante ne marche pas.
Demandez à votre médecin.
M. {t} a appelé.
Mme {t} demande un rappel.
Je m'appelle {F} {t}.
M. {j} a appelé.
Je m'appelle {F} {j}.
Une orange et un café
La lampe est cassée.
Le modèle Oslo est épuisé.
Parlez-vous anglais ?
La notice française manque.
Merci pour votre réponse !
Pouvez-vous m'aider ?
Le numéro de commande est {n}.
{P} a signé.
{P} et {P} sont venus le {d}.
Bonjour {F}, merci.
Dans quelle ville habitez-vous ?
Quelle entreprise ?
Mon entreprise ne paie pas.
La banque est fermée.
Couleur : noir
Statut : ouvert
`.trim().split('\n')

export const ES: readonly string[] = `
Vivo en {T}.
vivo en {T} desde hace {n} años
Nos mudamos de {T} a {T} en {d}.
Soy de {T}.
Nací en {T} y crecí en {T}.
Ciudad: {T}
Lugar de nacimiento: {T}
{s}, {z} {T}
{z} {T}, {C}
El tren a {T} llegó {n} minutos tarde.
La tienda de {T} está cerrada.
¿Pueden enviarlo a {T}?
{P} de {T} llamó el {d}.
{T} es una ciudad de {R}.
{T}, {d}
{T}
Nuestro almacén está en {T}.
Vivo en {C}.
País: {C}
¿Envían también a {C}?
Mi familia vive en {C}.
Viajamos a {C} el {d}.
La mercancía viene de {C}.
{T}, {C}
{C}
Salió de {C} en {d}.
Región: {R}
Provincia: {R}
Mis padres viven en {R}.
Pasamos las vacaciones en {R}.
{T} en {R}
Trabajo en {O}.
Empresa: {O}
Cliente: {O}
{O} no ha pagado la factura.
{P}, {O}
{P} de {O} ha llamado.
El contrato con {O} termina el {d}.
Estoy asegurado con {O}.
{O}, {s}, {z} {T}
Ella estudia en {O}.
Soy {J}.
Trabajo como {J}.
Profesión: {J}
Puesto: {J}
Cargo: {J}
Mi marido es {J} y yo soy {J}.
Ella es {J} en {T}.
{P}, {J}
{P}, {J} en {O}
{P} es {J} en {O}.
Mi padre era {J}.
Ahora es {J}.
La comida estaba buena.
El agente no responde.
El cliente quiere su dinero.
El repartidor no llamó.
La impresora no funciona.
Pregunte a su médico.
El señor {t} ha llamado.
La señora {t} pide una llamada.
Me llamo {F} {t}.
El señor {j} ha llamado.
Me llamo {F} {j}.
Una naranja y un café
La lámpara está rota.
El modelo Oslo está agotado.
¿Habla inglés?
Falta el manual en español.
¡Gracias por su respuesta!
¿Me puede ayudar?
El número de pedido es {n}.
{P} firmó.
{P} y {P} vinieron el {d}.
Hola {F}, gracias.
¿En qué ciudad vive?
¿Qué empresa es?
Mi empresa no lo paga.
El banco está cerrado.
Color: negro
Estado: abierto
`.trim().split('\n')
