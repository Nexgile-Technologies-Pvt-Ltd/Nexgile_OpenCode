# Every point of the standards, and of the laws of the United States, Singapore and Australia

The [ready sets](rules-for-laws.md) for SOC 2, ISO 27001, PCI DSS, the CCPA, FedRAMP, MAS, the PDPA of Singapore and the four for Australia name every point of their standard or law that asks for something, also those that
have nothing to do with agents. Each one is in one of four lists:

| List | What it means |
| --- | --- |
| Held by the product | Nexgile holds it for every agent and nobody can switch it off, or the set does it as soon as it is on |
| To be set | A setting, the people or the keys of an area have to be as the rule says. The page of the set names what is different, with a link to it |
| To be done by you | It happens outside of the product. For some of these the set asks a question. For the others you can write down how you do it |
| Not touched | It has nothing to do with what an agent does |

**This helps you to prepare. It is no approval, no certificate and no advice,** and it replaces no auditor. The team of Nexgile OpenCode read the standards on
30 December 2026, and those of the United States, Singapore and Australia on 31 December 2026. No lawyer and no auditor has checked the lists.

The words are ours. The texts of ISO and of the PCI Security Standards Council are protected and stand nowhere in this repository: take them from there. Each
table counts as its standard does. A point can be met by several rules, and then the strictest list counts: what has to be set stands under "To be set", also
when the program holds a part of it.

## SOC 2

Trust Services Criteria of the AICPA, 2017, with the points of focus of 2022: [the document](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022).

<!-- points: soc2 -->
61 points: 17 held by the product, 16 to be set, 25 to be done by you, 3 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| CC1.1 | The company stands by honesty, and says what it expects | To be done by you |  |
| CC1.2 | A board looks at how the company works, and is independent of it | Not touched |  |
| CC1.3 | It is clear who decides what, and who reports to whom | To be done by you |  |
| CC1.4 | You find the right people, train them and keep them | To be done by you |  |
| CC1.5 | Everybody answers for their part of the work | To be done by you |  |
| CC2.1 | Decisions rest on information that is complete and right | Held by the product | Everything is recorded |
| CC2.2 | Your people know what is expected of them | To be done by you |  |
| CC2.3 | Others outside know what they have to know | To be done by you |  |
| CC3.1 | The goals are clear enough to see what endangers them | To be done by you |  |
| CC3.2 | You look for what could go wrong, and how bad it would be | To be done by you |  |
| CC3.3 | You think of fraud too | To be done by you |  |
| CC3.4 | You notice changes that could make your rules useless | To be done by you |  |
| CC4.1 | Somebody looks regularly whether the rules still work | Held by the product | Somebody reads the alerts; Everything is recorded |
| CC4.2 | What does not work is told to those who can repair it | To be set | Somebody is told when something is wrong |
| CC5.1 | Rules and duties make a risk smaller, and nobody does everything alone | To be set | Whoever checks does not also act; A second person says yes |
| CC5.2 | The technology itself has rules too | Held by the product | An agent can do only what its package says; Every change is tested and approved |
| CC5.3 | What you have written down is also done | Held by the product | Every change of a setting is recorded |
| CC6.1 | Only the right people and programs get in | To be set | Only people with a role get in; Everybody has a name of their own; Everybody signs in again after some hours; Whoever does nothing signs in again; Passwords and keys are encrypted; The key that encrypts is changed; No key reaches a model |
| CC6.2 | Whoever gets access is known and approved first, and loses it when it is not needed | To be set | Everybody has a name of their own; Every role has somebody who gave it; Rights that nobody uses are taken away; Keys that nobody uses are taken away; Somebody looks at all roles twice a year |
| CC6.3 | Everybody has only the rights that their work needs | To be set | Only people with a role get in; Every role has somebody who gave it; Rights that nobody uses are taken away; Keys that nobody uses are taken away; An agent can do only what its package says; Whoever checks does not also act; Somebody looks at all roles twice a year |
| CC6.4 | Doors and rooms are locked | Not touched |  |
| CC6.5 | Old machines and disks are emptied before they go | Not touched |  |
| CC6.6 | What comes from outside is kept out | To be set | Orders in a text do nothing; Nexgile calls only the hosts that you name; Every line to a system is checked |
| CC6.7 | Data that travels or is taken along is protected | To be set | Every line to a system is checked; Every line is encrypted; What leaves is looked at |
| CC6.8 | Harmful software is kept out, or found | To be set | A scanner looks at every file; Only signed versions run |
| CC7.1 | A changed setting or a new weak spot is noticed | Held by the product | Every change of a setting is recorded; The newest version is installed |
| CC7.2 | Somebody is told when something is strange | To be set | Orders in a text do nothing; Somebody is told when something is wrong; Somebody reads the alerts; The record goes to your own log system |
| CC7.3 | What looks like an attack is looked into | To be set | Somebody reads the alerts; The record goes to your own log system; Nobody changes the record unseen; The record stays long enough |
| CC7.4 | There is a plan for an attack, and it is followed | Held by the product | A person can stop it; There is a plan for an incident |
| CC7.5 | After an attack you get back to work | To be done by you | There is a plan for an incident; A restore was tried this quarter |
| CC8.1 | Changes are approved, tested and written down | Held by the product | Only signed versions run; Every change of a setting is recorded; Every change is tested and approved; A second person says yes |
| CC9.1 | You are prepared for a longer interruption | To be done by you |  |
| CC9.2 | You know the risks of your suppliers | To be done by you | You know what your suppliers promise |
| A1.1 | There is enough capacity, and somebody watches it | To be set | There is a limit for what agents use |
| A1.2 | Copies are made, and the place is protected against fire, water and loss of power | To be set | The signed lists are copied elsewhere |
| A1.3 | Getting back from a copy is tried | To be done by you | A restore was tried this quarter |
| C1.1 | You know which information is confidential, and protect it | Held by the product | No key reaches a model; No model reads more than it needs |
| C1.2 | Confidential information is deleted when nobody needs it | To be set | Nothing is kept for ever; People are deleted when they ask |
| PI1.1 | It is written down which data a process needs | Held by the product | What comes in is checked first |
| PI1.2 | What comes in is complete and right | Held by the product | What comes in is checked first |
| PI1.3 | The work is done as it was meant | Held by the product | Every change is tested and approved; A fault does no harm |
| PI1.4 | What goes out is right, complete, on time and for the right people | Held by the product | What leaves is looked at; A second person says yes |
| PI1.5 | What is stored stays complete and right | To be set | Everything is recorded; Nobody changes the record unseen; The record stays long enough |
| P1.1 | People are told what happens with their data | To be done by you |  |
| P2.1 | People can choose, and their choice is kept | To be done by you |  |
| P3.1 | You collect only what you said you would | To be done by you |  |
| P3.2 | Where it needs a clear yes, you ask for it first | To be done by you |  |
| P4.1 | Personal data is used only for what you said | Held by the product | No model reads more than it needs |
| P4.2 | Personal data is kept only as long as you need it | To be set | Nothing is kept for ever |
| P4.3 | Personal data is deleted safely | To be set | Nothing is kept for ever; People are deleted when they ask |
| P5.1 | People can see their data | Held by the product | People get what is kept about them |
| P5.2 | People can have their data corrected | To be done by you |  |
| P6.1 | Others get personal data only with a yes | Held by the product | What leaves is looked at |
| P6.2 | You keep a list of what you gave to others | Held by the product | Everything is recorded |
| P6.3 | You keep a list of what got out without permission | To be done by you |  |
| P6.4 | Whoever works for you protects the data as you do | To be done by you | You know what your suppliers promise |
| P6.5 | Whoever works for you tells you when something got out | To be done by you | You know what your suppliers promise |
| P6.6 | You tell people and authorities when something got out | To be done by you | There is a plan for an incident |
| P6.7 | People can ask who got their data | Held by the product | People get what is kept about them |
| P7.1 | Personal data is right, complete and up to date | To be done by you |  |
| P8.1 | People can complain, and you answer | To be done by you |  |
<!-- end -->

## ISO 27001

ISO/IEC 27001:2022 with Amendment 1:2024: [the page of ISO](https://www.iso.org/standard/27001). Clauses 4 to 10, and the 93 controls of Annex A.

<!-- points: iso-27001 -->
123 points: 23 held by the product, 18 to be set, 66 to be done by you, 16 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| 4.1 | You know what around you matters for security | To be done by you |  |
| 4.2 | You know who expects what of you | To be done by you |  |
| 4.3 | It is written down what your security system covers | To be done by you |  |
| 4.4 | The security system exists, and gets better | To be done by you |  |
| 5.1 | The top of the company leads it | To be done by you |  |
| 5.2 | There is a policy, and everybody can read it | To be done by you |  |
| 5.3 | It is clear who has which duty | To be done by you |  |
| 6.1.1 | You plan for risks and for chances | To be done by you |  |
| 6.1.2 | You have one way to judge risks, and use it each time | To be done by you |  |
| 6.1.3 | For each risk you choose what to do, and say which controls apply and why | To be done by you |  |
| 6.2 | There are goals for security, and a plan for them | To be done by you |  |
| 6.3 | Changes to the security system are planned | To be done by you |  |
| 7.1 | There are enough people, time and money for it | To be done by you |  |
| 7.2 | Those who work on it know how | To be done by you |  |
| 7.3 | Everybody knows the policy and their own part in it | To be done by you |  |
| 7.4 | It is clear who talks to whom about security | To be done by you |  |
| 7.5.1 | What has to be written down is written down | To be done by you |  |
| 7.5.2 | A document has a title, a date and a yes of somebody | To be done by you |  |
| 7.5.3 | Documents are there when needed, and protected | Held by the product | Everything is recorded |
| 8.1 | What was planned is done, also by suppliers | To be done by you |  |
| 8.2 | Risks are judged again regularly, and after large changes | To be done by you |  |
| 8.3 | What was chosen against a risk is done | To be done by you |  |
| 9.1 | You measure whether security works | To be done by you | Somebody reads the alerts |
| 9.2.1 | You audit yourselves at planned times | To be done by you |  |
| 9.2.2 | There is a plan for these audits, and the auditors are impartial | To be done by you |  |
| 9.3.1 | The top of the company looks at all of it regularly | To be done by you |  |
| 9.3.2 | It looks at results, risks and what people say | To be done by you |  |
| 9.3.3 | What it decided is written down | To be done by you |  |
| 10.1 | The security system gets better all the time | To be done by you |  |
| 10.2 | What went wrong is corrected, and its cause too | To be done by you |  |
| A.5.1 | There are policies for security, and somebody approved them | To be done by you |  |
| A.5.2 | Everybody knows who has which duty for security | To be done by you |  |
| A.5.3 | Nobody does two duties that should check each other | To be set | A second person says yes; Whoever checks does not also act; Nobody is the only administrator |
| A.5.4 | Managers make sure that the rules are followed | To be done by you |  |
| A.5.5 | You know whom to call at an authority | To be done by you |  |
| A.5.6 | You hear from others in your field what is new | To be done by you |  |
| A.5.7 | You collect what is known about attacks | To be done by you |  |
| A.5.8 | Every project thinks of security | To be done by you |  |
| A.5.9 | There is a list of what you have, each with an owner | Held by the product | There is a list of agents, models and systems |
| A.5.10 | It is clear how information and tools may be used | To be done by you |  |
| A.5.11 | Whoever leaves gives everything back | Not touched |  |
| A.5.12 | Information is sorted by how much protection it needs | To be done by you |  |
| A.5.13 | Information carries a mark that says so | To be done by you |  |
| A.5.14 | There are rules for sending information to others | To be set | What leaves is looked at; Every line is encrypted |
| A.5.15 | There are rules for who may get in, and to what | Held by the product | Only people with a role get in; An agent can do only what its package says |
| A.5.16 | Each identity is known from its beginning to its end | Held by the product | Everybody has a name of their own |
| A.5.17 | Passwords and keys are given out and kept safely | To be set | No key reaches a model; Passwords and keys are encrypted; Passwords of systems are changed |
| A.5.18 | Rights are given, looked at again and taken away | To be set | Every role has somebody who gave it; Somebody looks at all roles twice a year; Rights that nobody uses are taken away; Keys that nobody uses are taken away; Access keys of programs end |
| A.5.19 | You know the risks of using suppliers | To be done by you | You know what your suppliers promise |
| A.5.20 | Security stands in the contract with each supplier | To be done by you | You know what your suppliers promise |
| A.5.21 | You know the risks along the supply chain of your technology | Held by the product | Only signed versions run |
| A.5.22 | You watch what suppliers do and change | To be done by you | You know what your suppliers promise |
| A.5.23 | There are rules for choosing, using and leaving cloud services | To be done by you | You know what your suppliers promise |
| A.5.24 | You are prepared for incidents | To be done by you | There is a plan for an incident |
| A.5.25 | Somebody decides which event is an incident | To be done by you | Somebody reads the alerts |
| A.5.26 | An incident is answered as planned | Held by the product | There is a plan for an incident; A person can stop it |
| A.5.27 | You learn from each incident | To be done by you |  |
| A.5.28 | Evidence is found and kept so that it counts | Held by the product | Nobody changes the record unseen |
| A.5.29 | Security holds during an interruption too | Held by the product | A fault does no harm |
| A.5.30 | Your technology comes back in the time that the business needs | To be done by you | A restore was tried this quarter |
| A.5.31 | You know what laws and contracts ask of you | To be done by you |  |
| A.5.32 | You respect what belongs to others, such as software and texts | To be done by you |  |
| A.5.33 | Records are protected against loss, change and strangers | To be set | Nobody changes the record unseen; The record stays long enough; The signed lists are copied elsewhere |
| A.5.34 | Personal data is protected as the law asks | Held by the product | No model reads more than it needs; People are deleted when they ask; People get what is kept about them |
| A.5.35 | Somebody independent looks at your security | To be done by you |  |
| A.5.36 | You check that your own rules are followed | Held by the product | Every change of a setting is recorded |
| A.5.37 | How things are done is written down for those who do them | To be done by you |  |
| A.6.1 | People are checked before they start | To be done by you |  |
| A.6.2 | Their contract says what they owe to security | To be done by you |  |
| A.6.3 | People learn about security, again and again | To be done by you |  |
| A.6.4 | It is clear what follows when somebody breaks the rules | To be done by you |  |
| A.6.5 | Duties go on after somebody leaves or changes their job | To be set | Every role has somebody who gave it; Rights that nobody uses are taken away |
| A.6.6 | People sign that they keep secrets | To be done by you |  |
| A.6.7 | Working from elsewhere is protected | To be done by you |  |
| A.6.8 | People can report what looks strange, quickly | To be done by you |  |
| A.7.1 | The building has borders | Not touched |  |
| A.7.2 | Only the right people come in | Not touched |  |
| A.7.3 | Offices and rooms are protected | Not touched |  |
| A.7.4 | Somebody watches the building | Not touched |  |
| A.7.5 | Fire, water and the like do little harm | Not touched |  |
| A.7.6 | There are rules for work in protected rooms | Not touched |  |
| A.7.7 | Desks are clear and screens are locked | Not touched |  |
| A.7.8 | Machines stand where they are safe | Not touched |  |
| A.7.9 | Machines outside of the building are protected | Not touched |  |
| A.7.10 | Disks and sticks are cared for until they are destroyed | Not touched |  |
| A.7.11 | A loss of power stops nothing | Not touched |  |
| A.7.12 | Cables are protected | Not touched |  |
| A.7.13 | Machines are maintained | Not touched |  |
| A.7.14 | Machines are emptied before they go | Not touched |  |
| A.8.1 | Laptops and phones are protected | Not touched |  |
| A.8.2 | Few people have special rights, and somebody looks at them | To be set | Nobody is the only administrator; Somebody looks at all roles twice a year |
| A.8.3 | Everybody sees only what the rules allow | Held by the product | Only people with a role get in |
| A.8.4 | Few people can read and change source code | To be done by you |  |
| A.8.5 | Signing in is safe | To be set | Everybody has a name of their own; Everybody signs in again after some hours; Whoever does nothing signs in again; Everybody needs a second factor to sign in |
| A.8.6 | There is enough capacity, now and later | To be set | There is a limit for what agents use |
| A.8.7 | Harmful software is kept out | To be set | A scanner looks at every file |
| A.8.8 | Weak spots are found and closed | To be done by you | The newest version is installed |
| A.8.9 | Settings are written down, kept and watched | Held by the product | Every change of a setting is recorded |
| A.8.10 | Information is deleted when nobody needs it | To be set | People are deleted when they ask; Nothing is kept for ever |
| A.8.11 | Data is hidden from those who need not see it | Held by the product | No model reads more than it needs |
| A.8.12 | Information does not leak | Held by the product | What leaves is looked at; No key reaches a model |
| A.8.13 | Copies are made, and tried | To be set | A restore was tried this quarter; The signed lists are copied elsewhere |
| A.8.14 | There is a second one of what must not fail | To be done by you |  |
| A.8.15 | What happens is logged, and the log is protected and read | To be set | The record stays long enough; The signed lists are copied elsewhere; Everything is recorded; The record goes to your own log system |
| A.8.16 | Somebody watches for strange behaviour | To be set | Somebody reads the alerts; The record goes to your own log system; Somebody is told when something is wrong |
| A.8.17 | All clocks show the same time | To be set | The clocks agree |
| A.8.18 | Tools that go around the rules are used by few | To be done by you |  |
| A.8.19 | Only approved software is installed | Held by the product | Only signed versions run |
| A.8.20 | Networks are protected | To be set | Nexgile calls only the hosts that you name |
| A.8.21 | The services of a network are safe | Held by the product | Every line to a system is checked |
| A.8.22 | Networks are kept apart from each other | To be done by you |  |
| A.8.23 | Dangerous addresses on the internet are closed | To be set | Nexgile calls only the hosts that you name |
| A.8.24 | There are rules for encryption and for its keys | To be set | Every line is encrypted; Passwords and keys are encrypted; The key that encrypts is changed |
| A.8.25 | Software is made in a safe way from the beginning | Held by the product | Every change is tested and approved |
| A.8.26 | It is clear what security an application needs | Held by the product | An agent can do only what its package says; Orders in a text do nothing; What comes in is checked first |
| A.8.27 | Systems are built on safe principles | To be done by you |  |
| A.8.28 | Code is written safely | To be done by you |  |
| A.8.29 | Security is tested before something is used | Held by the product | Every change is tested and approved |
| A.8.30 | You watch what others build for you | To be done by you |  |
| A.8.31 | Development, tests and real work are kept apart | Held by the product | Tests never touch real work |
| A.8.32 | Changes follow a fixed way | Held by the product | Every change of a setting is recorded; Every change is tested and approved |
| A.8.33 | Data for tests is chosen with care | Held by the product | Tests never touch real work |
| A.8.34 | An audit disturbs no running system | Held by the product | An auditor reads and changes nothing |
<!-- end -->

## PCI DSS

PCI DSS 4.0.1 of June 2024: [the library of the council](https://www.pcisecuritystandards.org/document_library/). All requirements, with those of Appendix A.

<!-- points: pci-dss -->
279 points: 39 held by the product, 21 to be set, 150 to be done by you, 69 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| 1.1.1 | The rules for network security are written down and known | To be done by you |  |
| 1.1.2 | It is clear who does what for network security | To be done by you |  |
| 1.2.1 | There is a standard for the settings of firewalls | To be done by you |  |
| 1.2.2 | Changes to connections and firewalls are approved | Held by the product | Every change of a setting is recorded |
| 1.2.3 | There is a drawing of the network, and it is right | To be done by you |  |
| 1.2.4 | There is a drawing of where card data flows | To be done by you |  |
| 1.2.5 | Each open port and service has a reason | To be done by you |  |
| 1.2.6 | Unsafe services have extra protection | To be done by you |  |
| 1.2.7 | Firewall rules are looked at every six months | To be done by you |  |
| 1.2.8 | The files with the settings of firewalls are protected | To be done by you |  |
| 1.3.1 | Only what is needed comes into the part with card data | To be done by you |  |
| 1.3.2 | Only what is needed goes out of the part with card data | To be set | Nexgile calls only the hosts that you name |
| 1.3.3 | A firewall stands between wireless networks and card data | To be done by you |  |
| 1.4.1 | A firewall stands between your network and strangers | To be done by you |  |
| 1.4.2 | From outside only public services can be reached | To be done by you |  |
| 1.4.3 | Forged addresses are blocked | To be done by you |  |
| 1.4.4 | Systems that store card data cannot be reached from outside | To be done by you |  |
| 1.4.5 | Inner addresses are told to nobody else | To be done by you |  |
| 1.5.1 | Laptops that use the internet and card data are protected | Not touched |  |
| 2.1.1 | The rules for safe settings are written down and known | To be done by you |  |
| 2.1.2 | It is clear who does what for safe settings | To be done by you |  |
| 2.2.1 | There is a standard for the settings of each kind of system | To be done by you |  |
| 2.2.2 | Accounts and passwords of the maker are changed or off | To be done by you |  |
| 2.2.3 | Work that needs different protection is kept apart | To be done by you |  |
| 2.2.4 | Only what is needed is switched on | To be done by you |  |
| 2.2.5 | Unsafe services have a reason and extra protection | To be done by you |  |
| 2.2.6 | Settings prevent misuse | To be done by you |  |
| 2.2.7 | Administrators work over encrypted lines | To be set | Every line is encrypted |
| 2.3.1 | Wireless devices do not keep the settings of the maker | Not touched |  |
| 2.3.2 | Keys of wireless networks change when somebody leaves | Not touched |  |
| 3.1.1 | The rules for stored card data are written down and known | To be done by you |  |
| 3.1.2 | It is clear who does what for stored card data | To be done by you |  |
| 3.2.1 | As little card data as possible is kept, and as short as possible | To be set | No card number is kept; Nothing is kept for ever |
| 3.3.1 | What proves a payment is not kept after it was used | To be done by you |  |
| 3.3.1.1 | The whole content of the magnetic stripe is not kept | To be done by you |  |
| 3.3.1.2 | The code printed on the card is not kept | To be done by you |  |
| 3.3.1.3 | The PIN is not kept | To be done by you |  |
| 3.3.2 | Until the payment is done, such data is encrypted | To be done by you |  |
| 3.3.3 | Issuers of cards keep such data only where they need it | To be done by you |  |
| 3.4.1 | Whoever sees a card number sees it shortened | Held by the product | No card number is kept |
| 3.4.2 | Nobody copies card numbers over remote access | Held by the product | No card number is kept |
| 3.5.1 | A stored card number cannot be read | Held by the product | No card number is kept |
| 3.5.1.1 | A digest of a card number is made with a key | To be done by you |  |
| 3.5.1.2 | Encrypting the whole disk is enough only for a disk that is taken out | To be done by you |  |
| 3.5.1.3 | With an encrypted disk, access is separate from the operating system | To be done by you |  |
| 3.6.1 | The keys for card data are protected | To be done by you |  |
| 3.6.1.1 | A service provider has described its encryption | To be done by you |  |
| 3.6.1.2 | Keys lie in one of the safe forms | To be done by you |  |
| 3.6.1.3 | Few people can reach a readable part of a key | To be done by you |  |
| 3.6.1.4 | Keys lie in few places | To be done by you |  |
| 3.7.1 | Keys are made strong | To be done by you |  |
| 3.7.2 | Keys are handed over safely | To be done by you |  |
| 3.7.3 | Keys are kept safely | To be done by you |  |
| 3.7.4 | Keys are changed at the end of their time | To be set | The key that encrypts is changed |
| 3.7.5 | Old or weak keys are taken out of use | To be set | The key that encrypts is changed |
| 3.7.6 | Nobody alone handles a readable key | To be done by you |  |
| 3.7.7 | Nobody can put another key in place of one | To be done by you |  |
| 3.7.8 | Those who care for keys have agreed to their duty | To be done by you |  |
| 3.7.9 | Customers of a service provider learn how to handle shared keys | To be done by you |  |
| 4.1.1 | The rules for sending card data are written down and known | To be done by you |  |
| 4.1.2 | It is clear who does what for sending card data | To be done by you |  |
| 4.2.1 | Card numbers travel only over well encrypted lines | To be set | Every line is encrypted; Every line to a system is checked |
| 4.2.1.1 | There is a list of the keys and certificates for it | To be done by you |  |
| 4.2.1.2 | Wireless networks with card data are well encrypted | Not touched |  |
| 4.2.2 | Card numbers in emails and chats are protected | Held by the product | No card number is kept |
| 5.1.1 | The rules against harmful software are written down and known | To be done by you |  |
| 5.1.2 | It is clear who does what against harmful software | To be done by you |  |
| 5.2.1 | Every system that needs one has a virus scanner | To be set | A scanner looks at every file |
| 5.2.2 | The scanner finds and removes harmful software | To be set | A scanner looks at every file |
| 5.2.3 | You look again at systems without a scanner | To be done by you |  |
| 5.2.3.1 | How often you do that follows from a risk analysis | To be done by you |  |
| 5.3.1 | The scanner keeps itself up to date | To be done by you |  |
| 5.3.2 | The scanner looks regularly, or all the time | To be done by you |  |
| 5.3.2.1 | How often it looks follows from a risk analysis | To be done by you |  |
| 5.3.3 | Sticks and disks are looked at when they are plugged in | To be done by you |  |
| 5.3.4 | The scanner keeps a log | To be done by you |  |
| 5.3.5 | Nobody switches the scanner off without permission | To be done by you |  |
| 5.4.1 | People are protected against false emails | To be done by you |  |
| 6.1.1 | The rules for safe software are written down and known | To be done by you |  |
| 6.1.2 | It is clear who does what for safe software | To be done by you |  |
| 6.2.1 | Your own software is made in a safe way | To be done by you |  |
| 6.2.2 | Developers learn about security once a year | To be done by you |  |
| 6.2.3 | Own software is looked through before it is used | Held by the product | Every change is tested and approved |
| 6.2.3.1 | When people look through it, it is not the author | To be done by you |  |
| 6.2.4 | Own software withstands the usual attacks | Held by the product | Orders in a text do nothing |
| 6.3.1 | New weak spots are found and ranked | To be done by you |  |
| 6.3.2 | There is a list of your own software and its parts | Held by the product | Only signed versions run |
| 6.3.3 | Updates that close a weak spot are installed in time | To be done by you | The newest version is installed |
| 6.4.1 | Public web pages are tested or protected (replaced by 6.4.2 on 31 March 2025) | Not touched |  |
| 6.4.2 | A program in front of public web pages stops attacks | To be done by you |  |
| 6.4.3 | Every script on a payment page is known and approved | Not touched |  |
| 6.5.1 | Changes have a reason, a test, a yes and a way back | Held by the product | Every change is tested and approved |
| 6.5.2 | After a large change all requirements are checked again | To be done by you |  |
| 6.5.3 | Development and tests are apart from real work | Held by the product | Tests never touch real work |
| 6.5.4 | Different people work in tests and in real work | To be set | Whoever checks does not also act |
| 6.5.5 | Real card numbers are not used in tests | Held by the product | Tests never touch real work |
| 6.5.6 | Data and accounts for tests go before real work begins | Held by the product | Tests never touch real work |
| 7.1.1 | The rules for access are written down and known | To be done by you |  |
| 7.1.2 | It is clear who does what for access | To be done by you |  |
| 7.2.1 | There is a model of who needs which access | Held by the product | Only people with a role get in |
| 7.2.2 | Everybody has the least rights that their work needs | Held by the product | An agent can do only what its package says |
| 7.2.3 | Somebody with the right to do so approves each access | Held by the product | Every role has somebody who gave it |
| 7.2.4 | All accounts and rights are looked at every six months | To be done by you | Somebody looks at all roles twice a year |
| 7.2.5 | Accounts of programs have the least rights too | Held by the product | An agent can do only what its package says |
| 7.2.5.1 | Accounts of programs are looked at regularly | To be set | Keys that nobody uses are taken away |
| 7.2.6 | Only few can ask a store of card data directly | Held by the product | Only people with a role get in |
| 7.3.1 | A system decides about access, for every part | Held by the product | Only people with a role get in |
| 7.3.2 | It gives rights by the work that somebody does | Held by the product | Only people with a role get in |
| 7.3.3 | It lets nobody in without a rule | Held by the product | Only people with a role get in |
| 8.1.1 | The rules for accounts are written down and known | To be done by you |  |
| 8.1.2 | It is clear who does what for accounts | To be done by you |  |
| 8.2.1 | Everybody has an account of their own | Held by the product | Everybody has a name of their own |
| 8.2.2 | Shared accounts are an exception, with a reason and an end | Held by the product | Everybody has a name of their own |
| 8.2.3 | A service provider has another login for each customer | To be done by you |  |
| 8.2.4 | Accounts are made, changed and deleted only with approval | Held by the product | Every role has somebody who gave it |
| 8.2.5 | Whoever leaves loses all access at once | To be set | Every role has somebody who gave it; Rights that nobody uses are taken away |
| 8.2.6 | Accounts that nobody uses go within 90 days | To be set | Rights that nobody uses are taken away; Keys that nobody uses are taken away |
| 8.2.7 | Suppliers get in only when needed, and are watched | To be done by you |  |
| 8.2.8 | After 15 minutes without work somebody signs in again | To be set | Whoever does nothing signs in again |
| 8.3.1 | Everybody proves who they are | Held by the product | Everybody has a name of their own |
| 8.3.2 | Passwords cannot be read, neither stored nor on their way | Held by the product | Passwords and keys are encrypted; No key reaches a model |
| 8.3.3 | You make sure who somebody is before you reset their password | To be done by you |  |
| 8.3.4 | After ten wrong tries an account is closed for a while | To be done by you |  |
| 8.3.5 | A first password is unique, and is changed at once | To be done by you |  |
| 8.3.6 | A password has 12 characters or more | To be done by you |  |
| 8.3.7 | Nobody takes one of their last four passwords again | To be done by you |  |
| 8.3.8 | People learn how to choose and keep a password | To be done by you |  |
| 8.3.9 | With a password alone, it changes every 90 days | To be done by you |  |
| 8.3.10 | Service providers tell customers to change passwords (replaced by 8.3.10.1 on 31 March 2025) | Not touched |  |
| 8.3.10.1 | With a service provider, a password alone changes every 90 days | Not touched |  |
| 8.3.11 | A token or a certificate belongs to one person | To be done by you |  |
| 8.4.1 | Administrators prove who they are with a second factor | To be done by you | Everybody needs a second factor to sign in |
| 8.4.2 | Everybody with access to card data uses a second factor | To be done by you | Everybody needs a second factor to sign in |
| 8.4.3 | From outside, everybody uses a second factor | To be done by you | Everybody needs a second factor to sign in |
| 8.5.1 | The second factor cannot be gone around | To be done by you | Everybody needs a second factor to sign in |
| 8.6.1 | Accounts of programs that a person could use have a reason and an end | To be done by you |  |
| 8.6.2 | Their passwords stand in no script and no code | Held by the product | Passwords and keys are encrypted |
| 8.6.3 | Their passwords change regularly, and are strong | To be set | Access keys of programs end; Passwords of systems are changed |
| 9.1.1 | The rules for buildings and paper are written down and known | Not touched |  |
| 9.1.2 | It is clear who does what for buildings and paper | Not touched |  |
| 9.2.1 | Rooms with card data have a controlled entrance | Not touched |  |
| 9.2.1.1 | Cameras or locks say who was there | Not touched |  |
| 9.2.2 | Network sockets in public places are off | Not touched |  |
| 9.2.3 | Wireless devices and cables are out of reach | Not touched |  |
| 9.2.4 | Unused consoles are locked | Not touched |  |
| 9.3.1 | Your people get in only where they need to | Not touched |  |
| 9.3.1.1 | Access to rooms with card data ends when somebody leaves | Not touched |  |
| 9.3.2 | Visitors are approved, marked and never alone | Not touched |  |
| 9.3.3 | Visitors give their badge back | Not touched |  |
| 9.3.4 | There is a list of visitors | Not touched |  |
| 9.4.1 | Paper and disks with card data are locked away | Not touched |  |
| 9.4.1.1 | Copies on disks and tapes lie in a safe place | Not touched |  |
| 9.4.1.2 | Somebody looks at this place once a year | Not touched |  |
| 9.4.2 | Paper and disks are marked by how much protection they need | Not touched |  |
| 9.4.3 | What is sent is sent safely | Not touched |  |
| 9.4.4 | A manager approves it when such media leave | Not touched |  |
| 9.4.5 | There is a list of all media with card data | Not touched |  |
| 9.4.5.1 | This list is checked once a year | Not touched |  |
| 9.4.6 | Paper with card data is destroyed when nobody needs it | Not touched |  |
| 9.4.7 | Disks with card data are destroyed, or made unreadable | Not touched |  |
| 9.5.1 | Card terminals are protected against tampering | Not touched |  |
| 9.5.1.1 | There is a list of all terminals | Not touched |  |
| 9.5.1.2 | Terminals are looked at regularly | Not touched |  |
| 9.5.1.3 | People at terminals know how to notice tampering | Not touched |  |
| 10.1.1 | The rules for logs are written down and known | To be done by you |  |
| 10.1.2 | It is clear who does what for logs | To be done by you |  |
| 10.2.1 | Every part writes a log | Held by the product | Everything is recorded |
| 10.2.1.1 | The log shows who looked at card data | Held by the product | Everything is recorded |
| 10.2.1.2 | The log shows what administrators did | Held by the product | Every change of a setting is recorded |
| 10.2.1.3 | The log shows who read the log | To be done by you |  |
| 10.2.1.4 | The log shows who tried to get in and could not | To be done by you |  |
| 10.2.1.5 | The log shows changes to accounts and rights | Held by the product | Every role has somebody who gave it |
| 10.2.1.6 | The log shows when a log was started or stopped | Held by the product | Everything is recorded |
| 10.2.1.7 | The log shows what was made or deleted in a system | Held by the product | Everything is recorded |
| 10.2.2 | Each entry says who, what, when, where and whether it worked | Held by the product | Everything is recorded |
| 10.3.1 | Few people can read the logs | Held by the product | Only people with a role get in |
| 10.3.2 | Nobody can change a log | Held by the product | Nobody changes the record unseen |
| 10.3.3 | Logs are copied to another place at once | To be set | The signed lists are copied elsewhere |
| 10.3.4 | A changed log is noticed | Held by the product | Nobody changes the record unseen |
| 10.4.1 | Somebody looks at the important logs every day | To be done by you | Somebody reads the alerts |
| 10.4.1.1 | A program helps to look | To be set | The record goes to your own log system |
| 10.4.2 | The other logs are looked at regularly | To be done by you | Somebody reads the alerts |
| 10.4.2.1 | How often follows from a risk analysis | To be done by you |  |
| 10.4.3 | What was found is followed up | To be done by you | Somebody reads the alerts |
| 10.5.1 | Logs stay for 12 months, the last three at hand | To be set | The record stays long enough |
| 10.6.1 | Clocks are kept right by a program | To be set | The clocks agree |
| 10.6.2 | All systems get their time from the same source | To be set | The clocks agree |
| 10.6.3 | Nobody changes the time without permission | To be done by you |  |
| 10.7.1 | Service providers notice when a protection fails (replaced by 10.7.2 on 31 March 2025) | Not touched |  |
| 10.7.2 | Somebody is told at once when a protection fails | To be set | Somebody is told when something is wrong |
| 10.7.3 | A failed protection is repaired quickly | To be set | Somebody is told when something is wrong |
| 11.1.1 | The rules for security tests are written down and known | To be done by you |  |
| 11.1.2 | It is clear who does what for security tests | To be done by you |  |
| 11.2.1 | Unknown wireless devices are found every three months | Not touched |  |
| 11.2.2 | There is a list of the approved ones | Not touched |  |
| 11.3.1 | You scan for weak spots from inside every three months | To be done by you |  |
| 11.3.1.1 | Weak spots that are less serious are closed too | To be done by you |  |
| 11.3.1.2 | These scans sign in to the systems | To be done by you |  |
| 11.3.1.3 | You scan from inside after a large change | To be done by you |  |
| 11.3.2 | An approved company scans from outside every three months | To be done by you |  |
| 11.3.2.1 | You scan from outside after a large change | To be done by you |  |
| 11.4.1 | There is a way in which you let somebody try to break in | To be done by you |  |
| 11.4.2 | Somebody tries it from inside once a year | To be done by you |  |
| 11.4.3 | Somebody tries it from outside once a year | To be done by you |  |
| 11.4.4 | What they found is repaired and tried again | To be done by you |  |
| 11.4.5 | You test that networks are really apart, once a year | To be done by you |  |
| 11.4.6 | A service provider tests that every six months | To be done by you |  |
| 11.4.7 | A service provider lets its customers test | Not touched |  |
| 11.5.1 | Attacks on the network are noticed | To be done by you |  |
| 11.5.1.1 | A service provider notices hidden ways of harmful software | To be done by you |  |
| 11.5.2 | A changed program file is noticed | Held by the product | Only signed versions run |
| 11.6.1 | A changed payment page is noticed | Not touched |  |
| 12.1.1 | There is a policy for security, and people know it | To be done by you |  |
| 12.1.2 | It is looked at once a year | To be done by you |  |
| 12.1.3 | It says what everybody has to do | To be done by you |  |
| 12.1.4 | Somebody at the top answers for security | To be done by you |  |
| 12.2.1 | It is clear how people may use devices and tools | To be done by you |  |
| 12.3.1 | Where you choose how often, a risk analysis says why | To be done by you |  |
| 12.3.2 | So it does where you meet a requirement in a way of your own | To be done by you |  |
| 12.3.3 | You look at your encryption once a year | To be done by you |  |
| 12.3.4 | You look at your machines and software once a year | To be done by you |  |
| 12.4.1 | At a service provider somebody at the top answers for this standard | To be done by you |  |
| 12.4.2 | It checks every three months whether the rules are followed | To be done by you |  |
| 12.4.2.1 | What came out is written down | To be done by you |  |
| 12.5.1 | There is a list of all systems that this standard is about | To be done by you |  |
| 12.5.2 | You confirm once a year what the standard covers | To be done by you |  |
| 12.5.2.1 | A service provider does so every six months | To be done by you |  |
| 12.5.3 | And after a large change in the company | To be done by you |  |
| 12.6.1 | People learn about security | To be done by you |  |
| 12.6.2 | What they learn is looked at once a year | To be done by you |  |
| 12.6.3 | They learn it when they start, and every year | To be done by you |  |
| 12.6.3.1 | They learn about false emails and calls | To be done by you |  |
| 12.6.3.2 | They learn how they may use devices and tools | To be done by you |  |
| 12.7.1 | People who will work with card data are checked first | To be done by you |  |
| 12.8.1 | There is a list of suppliers with access to card data | To be done by you | You know what your suppliers promise |
| 12.8.2 | Each has agreed in writing to protect it | To be done by you | You know what your suppliers promise |
| 12.8.3 | You look at a supplier before you sign | To be done by you | You know what your suppliers promise |
| 12.8.4 | You check once a year whether they keep this standard | To be done by you | You know what your suppliers promise |
| 12.8.5 | It is clear who meets which requirement | To be done by you | You know what your suppliers promise |
| 12.9.1 | A service provider agrees in writing to protect the data | To be done by you |  |
| 12.9.2 | It helps its customers to check that | To be done by you |  |
| 12.10.1 | There is a plan for incidents | Held by the product | There is a plan for an incident; A person can stop it |
| 12.10.2 | The plan is looked at and tried once a year | To be done by you | There is a plan for an incident |
| 12.10.3 | Somebody can be reached at any hour | To be done by you |  |
| 12.10.4 | These people are trained | To be done by you |  |
| 12.10.4.1 | How often follows from a risk analysis | To be done by you |  |
| 12.10.5 | The plan covers what your warnings tell | To be done by you |  |
| 12.10.6 | The plan gets better after each incident | To be done by you |  |
| 12.10.7 | There is a plan for card numbers in a wrong place | Held by the product | No card number is kept |
| A1.1.1 | A host and its customers cannot reach each other's systems | Not touched |  |
| A1.1.2 | A customer reaches only their own data | Not touched |  |
| A1.1.3 | A customer uses only their own share | Not touched |  |
| A1.1.4 | A host tests every six months that customers are apart | Not touched |  |
| A1.2.1 | Each customer has logs of their own | Not touched |  |
| A1.2.2 | A host can look into an incident of one customer | Not touched |  |
| A1.2.3 | Customers can report weak spots | Not touched |  |
| A2.1.1 | Old terminals with weak encryption are proven safe | Not touched |  |
| A2.1.2 | Service providers have a plan to replace weak encryption | Not touched |  |
| A2.1.3 | Service providers also offer strong encryption | Not touched |  |
| A3.1.1 | Somebody at the top answers for a program that keeps this standard | Not touched |  |
| A3.1.2 | The program says what is done every day | Not touched |  |
| A3.1.3 | It names who does it | Not touched |  |
| A3.1.4 | These people are trained once a year | Not touched |  |
| A3.2.1 | Every three months you confirm what the standard covers | Not touched |  |
| A3.2.2 | Every change is checked for what it does to that | Not touched |  |
| A3.2.2.1 | After a change, all requirements still hold | Not touched |  |
| A3.2.3 | A change of the company is looked at too | Not touched |  |
| A3.2.4 | Networks are tested to be apart every six months | Not touched |  |
| A3.2.5 | You look for card numbers in places where none should be | Not touched |  |
| A3.2.5.1 | The way in which you look is proven to work | Not touched |  |
| A3.2.5.2 | There is a plan for what you find | Not touched |  |
| A3.2.6 | Card numbers that leave by a wrong way are stopped | Not touched |  |
| A3.2.6.1 | There is a plan for that too | Not touched |  |
| A3.3.1 | A failed protection is noticed at once | Not touched |  |
| A3.3.1.1 | It is repaired quickly | Not touched |  |
| A3.3.2 | Machines and software are looked at once a year | Not touched |  |
| A3.3.3 | Every three months you check that daily work is done | Not touched |  |
| A3.4.1 | Accounts with access to card data are looked at every six months | Not touched |  |
| A3.5.1 | Signs of an attack across several systems are noticed | Not touched |  |
<!-- end -->

## CCPA

California Consumer Privacy Act (Civil Code from 1798.100 on) and the regulations (11 CCR from 7000 on): [the page of the agency](https://cppa.ca.gov/regulations/). Listed are the sections that ask a business for something. Definitions,
exemptions and what the agency itself does are not among them.

<!-- points: ccpa -->
92 points: 17 held by the product, 5 to be set, 67 to be done by you, 3 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| 1798.100(a) | People are told before you collect: which data, what for, whether it is sold, and how long it stays | To be done by you | People are told before their data is collected |
| 1798.100(b) | Whoever decides about data that others collect shows the same notice on their own page or premises | To be done by you | People are told before their data is collected |
| 1798.100(c) | Data is collected, used, kept and passed on only as far as its purpose needs it | To be set | Data is used only for what people were told; Nothing is kept for ever |
| 1798.100(d) | There is a contract with everybody who gets the data, and it binds them to the same protection | To be done by you | You know what your suppliers promise |
| 1798.100(e) | The security of the data fits what it is | To be set | Only people with a role get in; Passwords and keys are encrypted; Every line is encrypted |
| 1798.105(b) | People are told that they can ask for their data to be deleted | To be done by you |  |
| 1798.105(c) | Data is deleted when a person asks for it, also at everybody who got it from you | Held by the product | Each request of a person is followed to its end; People are deleted when they ask |
| 1798.106(b) | People are told that they can ask for wrong data to be corrected | To be done by you |  |
| 1798.106(c) | Wrong data is corrected when a person asks for it | Held by the product | Each request of a person is followed to its end |
| 1798.110(b) | Whoever asks learns which data you have about them, where it is from, and who gets it | Held by the product | Each request of a person is followed to its end; People get what is kept about them |
| 1798.110(c) | The privacy policy names the kinds of data, their sources, their purposes and who gets them | To be done by you |  |
| 1798.115(b) | Whoever asks learns which data was sold or shared, and with whom | Held by the product | Each request of a person is followed to its end |
| 1798.115(c) | The privacy policy says which kinds of data were sold, shared or passed on in the last year | To be done by you |  |
| 1798.115(d) | Data that you have bought is not sold again before the person was told and could say no | To be done by you |  |
| 1798.120(b) | People are told that their data may be sold or shared, and that they can say no | To be done by you | A no to selling data is followed |
| 1798.120(c) | Data of children under 16 is sold only after a yes, under 13 only after the yes of a parent | To be done by you |  |
| 1798.120(d) | After a no, the data of this person is not sold or shared any more | To be done by you | A no to selling data is followed |
| 1798.121(a) | People can limit what sensitive data is used for, and they are told so | To be done by you | People are told before their data is collected |
| 1798.121(b) | After such a wish, sensitive data is used only for what the service itself needs | Held by the product | No model reads more than it needs; What leaves is looked at |
| 1798.125(a) | Nobody is treated worse because they used one of these rights | To be done by you |  |
| 1798.125(b) | A reward for data is fair, is explained, and needs a yes that can be taken back | To be done by you |  |
| 1798.130(a)(1) | There are two ways or more to send in a request, one of them without a charge | To be done by you |  |
| 1798.130(a)(2) | Requests are answered without a charge within 45 days, once with 45 more, after a look at who asks | To be set | Requests are answered in time |
| 1798.130(a)(3) | Everything about the person is found for the answer, and handed over in a form that they can use | Held by the product | People get what is kept about them |
| 1798.130(a)(4) | What was sold and what was passed on stands in the answer in two lists | To be done by you |  |
| 1798.130(a)(5) | The privacy policy stands on your page and is renewed once a year | To be done by you | People are told before their data is collected |
| 1798.130(a)(6) | Whoever answers questions about privacy knows the law and these rights | To be done by you |  |
| 1798.130(a)(7) | What somebody tells you to prove who they are is used for nothing else | Held by the product | Nobody gets or deletes data before it is clear who asks |
| 1798.135(a) | Clear links lead to “Do not sell or share” and to “Limit the use” | To be done by you | A no to selling data is followed |
| 1798.135(b) | A signal that the browser sends counts as a no | To be done by you |  |
| 1798.135(c) | A no needs no account, is kept, and nobody asks again for a year | To be done by you | A no to selling data is followed |
| 1798.135(e) | Somebody else can say no for a person | To be done by you |  |
| 1798.135(f) | A no reaches everybody who gets the data for you | To be done by you | A no to selling data is followed |
| 1798.136 | A browser has a setting that says no for its user | Not touched |  |
| 1798.140(m) | Data without names stays so: you say it in public, try nothing to undo it, and bind others by contract | To be done by you |  |
| 1798.145(h) | Whoever needs longer, or does nothing, tells the person in time and says why | To be set | Requests are answered in time |
| 1798.148 | Nobody finds out again who the patients behind data without names are | Not touched |  |
| 1798.150(a) | Data that others could misuse is encrypted, because people can go to court after a theft of plain data | Held by the product | What leaves is looked at; No key reaches a model; There is a plan for an incident |
| 7002 | What you do with data is what a person expects, or they said yes to it | To be done by you | Data is used only for what people were told |
| 7003 | What you tell people is easy to read, also on a phone, with a screen reader and in their language | To be done by you |  |
| 7004 | Forms are easy, both choices weigh the same, and nothing tricks people into a yes | To be done by you |  |
| 7010 | Every notice that the law asks for is there | To be done by you | People are told before their data is collected |
| 7011 | The privacy policy has everything that the agency lists | To be done by you |  |
| 7012 | The notice stands where the data is collected, before it begins, also in an app and on the phone | To be done by you | People are told before their data is collected |
| 7013 | The link “Do not sell or share my personal information” works at once | To be done by you | A no to selling data is followed |
| 7014 | The link “Limit the use of my sensitive personal information” works at once | To be done by you |  |
| 7015 | One link can stand for both, with the picture that the agency gives | To be done by you |  |
| 7016 | The notice about a reward says what the data is worth and how to leave again | To be done by you |  |
| 7020 | Requests can come in the way in which people deal with you, also with a form on paper | To be done by you |  |
| 7021 | A receipt goes out within 10 working days, and the answer within 45 days | To be set | Requests are answered in time |
| 7022 | A deletion reaches every place, your suppliers and the buyers, and the person hears of what stays and why | Held by the product | Each request of a person is followed to its end; People are deleted when they ask |
| 7023 | A correction reaches every place and stays there, and a refused one can be explained by the person | Held by the product | Each request of a person is followed to its end |
| 7024 | The answer about what you have names everything since 2022, but no password and no full number of a document | Held by the product | Each request of a person is followed to its end; People get what is kept about them |
| 7025 | A signal of the browser is followed, for this browser and for everybody whom you know by it | To be done by you | A no to selling data is followed |
| 7026 | A no to selling holds after 15 working days at the latest, without a proof of who asks | To be done by you | A no to selling data is followed |
| 7027 | A wish to limit holds after 15 working days at the latest, without a proof of who asks | Held by the product | No model reads more than it needs; What leaves is looked at |
| 7028 | A yes after a no needs two steps | To be done by you |  |
| 7050 | A supplier uses the data only for what the contract with you says | To be done by you | You know what your suppliers promise |
| 7051 | The contract with a supplier has everything that the agency lists | To be done by you | You know what your suppliers promise |
| 7052 | A buyer follows a no and a wish to delete that you pass on | To be done by you |  |
| 7053 | The contract with a buyer has everything that the agency lists | To be done by you | You know what your suppliers promise |
| 7060 | There is a written way to find out who asks, and it asks for as little as possible | Held by the product | Nobody gets or deletes data before it is clear who asks |
| 7061 | Whoever has an account signs in again before you hand out or delete anything | To be done by you |  |
| 7062 | Of others you compare two or three things that you know already, the more sensitive the more | Held by the product | Nobody gets or deletes data before it is clear who asks |
| 7063 | Whoever asks for somebody else shows the permission of that person | Held by the product | Nobody gets or deletes data before it is clear who asks |
| 7070 | Under 13 you find out whether the yes really comes from a parent | To be done by you |  |
| 7071 | From 13 to 15 the child says yes in two steps | To be done by you |  |
| 7072 | The privacy policy describes both ways for children | To be done by you |  |
| 7080 | A price or a service is different only as far as the data is worth it | To be done by you |  |
| 7081 | You can say how you have worked out what the data is worth | To be done by you |  |
| 7100 | Everybody who handles requests knows the law, and how to lead people to their rights | To be done by you |  |
| 7101 | For 24 months you keep each request: the day, what was asked and how, the day of the answer, and why not | Held by the product | Each request of a person is followed to its end |
| 7102 | With data of 10 million people or more you publish how many requests came and how quickly you answered | To be done by you |  |
| 7120 | Whoever puts the security of many people at risk has it audited every year | To be done by you |  |
| 7121 | The first audit is done by April 2028, 2029 or 2030, by the size of the company | To be done by you |  |
| 7122 | The auditor is independent, and what they find goes to the management | To be done by you |  |
| 7123 | The audit looks at sign-in, encryption, accounts, lists of systems, patches, logs, training and more | To be done by you |  |
| 7124 | A member of the management confirms the audit to the agency each year | To be done by you |  |
| 7150 | There is an assessment of the risk before data is sold, is sensitive, trains a machine or decides about people | To be done by you |  |
| 7151 | Those who do the work take part in the assessment | To be done by you |  |
| 7152 | The assessment weighs what is gained against what could go wrong, and says what is done against it | To be done by you | Groups of people are treated alike |
| 7153 | Whoever gives others a trained machine hands over what they need for their own assessment | To be done by you |  |
| 7154 | Work whose risk is greater than its use is not done | To be done by you |  |
| 7155 | The assessment is looked at every three years, and within 45 days after a change | To be done by you |  |
| 7156 | One assessment may stand for work of the same kind, or be one that another law asked for | To be done by you |  |
| 7157 | Each year the agency hears how many assessments there were | To be done by you |  |
| 7200 | From 1 January 2027 on, programs that decide in place of a person follow three more sections | To be done by you |  |
| 7220 | Before a program decides about somebody, they learn of it, of how it works and of what they can do | To be done by you | People know that a machine takes part |
| 7221 | People can say no to such a decision, or have a person look at it who can change it | To be done by you | People can ask a person to decide |
| 7222 | Whoever asks learns how the program came to its decision about them | Held by the product | A decision can be explained; Everything is recorded |
| 7271 | Insurers follow this law for what the insurance law does not cover | Not touched |  |
| 7304 | The agency can audit you at any time, also without a word before | To be done by you |  |
<!-- end -->

## FedRAMP Moderate

The controls of [Rev5 class C](https://www.fedramp.gov/2026/providers/rev5/c/controls/) in the Consolidated Rules for 2026. Nexgile itself has no approval of FedRAMP.

<!-- points: fedramp -->
322 points: 42 held by the product, 24 to be set, 201 to be done by you, 55 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| AC-1 | There are written rules about who may get in, and somebody renews them | To be done by you |  |
| AC-2 | Accounts are made, changed and ended by somebody who may, and are looked at | Held by the product | Every role has somebody who gave it; Somebody looks at all roles twice a year |
| AC-2(1) | Accounts are managed by a program and not by hand | To be done by you |  |
| AC-2(2) | Accounts for a short time or for an emergency end by themselves | To be done by you |  |
| AC-2(3) | Accounts that nobody uses, or that nobody needs any more, are switched off | To be set | Rights that nobody uses are taken away; Keys that nobody uses are taken away |
| AC-2(4) | Every change of an account is recorded by itself | Held by the product | Every role has somebody who gave it |
| AC-2(5) | People are signed out when they do nothing for a while | To be set | Whoever does nothing signs in again |
| AC-2(7) | Accounts of administrators follow roles, are watched, and end when nobody needs them | To be done by you |  |
| AC-2(9) | An account that several people share is allowed only for a reason that is written down | To be done by you |  |
| AC-2(12) | Strange use of an account is noticed and told | To be done by you |  |
| AC-2(13) | The account of somebody who has become a danger is switched off within an hour | To be done by you |  |
| AC-3 | Everybody gets only what their rights allow | Held by the product | Only people with a role get in |
| AC-4 | Data goes only where the rules let it go | Held by the product | Only people with a role get in |
| AC-4(21) | Different kinds of data flow apart from each other | To be done by you |  |
| AC-5 | No one person can do everything that belongs together | To be set | Whoever checks does not also act |
| AC-6 | Everybody has as few rights as their work needs | Held by the product | An agent can do only what its package says |
| AC-6(1) | Only people who are named get at functions of security | To be done by you |  |
| AC-6(2) | Administrators use another account for their everyday work | Held by the product | An auditor reads and changes nothing |
| AC-6(5) | Accounts of administrators are only for people who are named | To be done by you |  |
| AC-6(7) | Somebody looks at the rights once a year, and takes away what nobody needs | To be done by you | Somebody looks at all roles twice a year |
| AC-6(9) | What an administrator does is recorded | Held by the product | Every change of a setting is recorded |
| AC-6(10) | Nobody without the right for it can use a function of administrators | Held by the product | An agent can do only what its package says |
| AC-7 | After several wrong attempts to sign in, an account is shut for a time | To be done by you |  |
| AC-8 | Before they sign in, people read that this system belongs to the government and is watched | To be done by you |  |
| AC-11 | A machine locks itself when nobody is there | To be done by you |  |
| AC-11(1) | A locked machine shows nothing of what was on it | To be done by you |  |
| AC-12 | A session ends by itself | To be set | Whoever does nothing signs in again |
| AC-14 | It is written down what somebody may do without signing in | Held by the product | Everybody has a name of their own |
| AC-17 | Work from outside follows rules, and each way in is approved | To be done by you |  |
| AC-17(1) | Work from outside is watched and controlled by a program | To be done by you |  |
| AC-17(2) | The line of whoever works from outside is encrypted | To be done by you |  |
| AC-17(3) | Work from outside goes through few places that are watched | To be done by you |  |
| AC-17(4) | Commands of administrators come from outside only for a reason that is written down | To be done by you |  |
| AC-18 | Wireless networks follow rules, and each is approved | Not touched |  |
| AC-18(1) | Wireless networks are encrypted, and people sign in to them | Not touched |  |
| AC-18(3) | Wireless parts that nobody needs are switched off | Not touched |  |
| AC-19 | Phones and tablets follow rules, and each is approved | Not touched |  |
| AC-19(5) | Phones and tablets are encrypted | Not touched |  |
| AC-20 | Systems of others may be used only under conditions that are agreed | To be done by you |  |
| AC-20(1) | Systems of others are used only after a look at how safe they are | To be done by you |  |
| AC-20(2) | Own memory sticks are used on systems of others only within limits | Not touched |  |
| AC-21 | Whoever passes information on knows whether the other one may have it | To be done by you |  |
| AC-22 | Somebody looks at what is put on a public page, before and after | To be done by you |  |
| AT-1 | There are written rules about training, and somebody renews them | To be done by you |  |
| AT-2 | Everybody learns about security and privacy, at the start and every year | To be done by you |  |
| AT-2(2) | People learn how to notice a danger from inside | To be done by you |  |
| AT-2(3) | People learn how others trick them into telling something | To be done by you |  |
| AT-3 | Whoever has a special role learns what belongs to it | To be done by you |  |
| AT-4 | It is written down who has learned what | To be done by you |  |
| AU-1 | There are written rules about the logs, and somebody renews them | To be done by you |  |
| AU-2 | It is decided which events are recorded, and why these | Held by the product | Everything is recorded |
| AU-3 | Each entry says what happened, when, where, from where, how it ended and who it was | Held by the product | Everything is recorded |
| AU-3(1) | Entries have more details where they are needed | Held by the product | Everything is recorded |
| AU-4 | There is enough room for the logs | To be done by you |  |
| AU-5 | Somebody is told when the log does not work | To be set | Somebody is told when something is wrong |
| AU-6 | Somebody looks at the logs every week and tells what is strange | To be done by you | Somebody reads the alerts |
| AU-6(1) | A program helps to look at the logs and to tell about them | To be set | The record goes to your own log system |
| AU-6(3) | Logs of different systems are looked at together | To be set | The record goes to your own log system |
| AU-7 | The log can be searched, and reports made from it, without a change of it | Held by the product | Everything is recorded |
| AU-7(1) | Entries can be sorted and searched by their fields | To be done by you |  |
| AU-8 | Each entry has a time that is exact | To be set | The clocks agree |
| AU-9 | Nobody without the right for it reads, changes or deletes the log | To be set | Nobody changes the record unseen; The signed lists are copied elsewhere |
| AU-9(4) | Only some of the administrators manage the log | Held by the product | An auditor reads and changes nothing |
| AU-11 | The log stays long enough to find out what happened | To be set | The record stays long enough |
| AU-12 | The system writes the log by itself, and somebody chooses what goes in | Held by the product | Everything is recorded |
| CA-1 | There are written rules about assessments, and somebody renews them | To be done by you |  |
| CA-2 | The controls are looked at every year, and a report says what was found | To be done by you |  |
| CA-2(1) | Whoever looks at them is independent | To be done by you |  |
| CA-2(3) | Results of another assessor can be used | To be done by you |  |
| CA-3 | Each connection to another system is agreed in writing | To be set | Nexgile calls only the hosts that you name |
| CA-6 | Somebody high up says yes to the use of the system | To be done by you |  |
| CA-7 | How safe the system is, is watched all the time and not only once a year | To be done by you | Somebody reads the alerts |
| CA-7(1) | Independent people take part in it | To be done by you |  |
| CA-7(4) | Watching shows whether the controls work, whether rules are kept, and what has changed | To be done by you |  |
| CA-8 | Somebody tries to break in, on your order, every year | To be done by you |  |
| CA-8(1) | Whoever tries to break in is independent | To be done by you |  |
| CA-8(2) | A team acts like a real attacker | To be done by you |  |
| CA-9 | Connections inside the system are known and approved | To be done by you |  |
| CM-1 | There are written rules about the settings of systems, and somebody renews them | To be done by you |  |
| CM-2 | It is written down how the system is set up | To be done by you |  |
| CM-2(2) | A program keeps this description up to date | To be done by you |  |
| CM-2(3) | Descriptions of before are kept, to go back to them | To be done by you |  |
| CM-2(7) | Machines that go to risky places are set up in another way, and looked at when they are back | To be done by you |  |
| CM-3 | Changes are proposed, looked at, approved and recorded | Held by the product | Every change is tested and approved; A second person says yes |
| CM-3(2) | Changes are tested before they are used | Held by the product | Every change is tested and approved; Tests never touch real work |
| CM-3(4) | Somebody for security and somebody for privacy take part in changes | To be done by you |  |
| CM-4 | Before a change somebody looks at what it does to security and privacy | Held by the product | Every change is tested and approved; Tests never touch real work |
| CM-4(2) | After a change somebody looks whether the controls still work | To be done by you |  |
| CM-5 | Only people who may can change the system | Held by the product | A second person says yes |
| CM-5(1) | A program holds this, and records who changed what | Held by the product | Every change of a setting is recorded |
| CM-5(5) | Few people can change the system that is in use, and somebody looks at them | To be done by you |  |
| CM-6 | Settings are as strict as they can be, and each exception is approved | Held by the product | Every change of a setting is recorded |
| CM-6(1) | A program sets the settings and looks whether they hold | To be done by you |  |
| CM-7 | Only functions, ports and services that are needed are switched on | Held by the product | An agent can do only what its package says |
| CM-7(1) | Somebody looks for functions that nobody needs, and switches them off | To be done by you |  |
| CM-7(2) | Programs that are not allowed cannot start | To be done by you |  |
| CM-7(5) | Only programs on a list may run | Held by the product | An agent can do only what its package says |
| CM-8 | There is a list of all parts of the system | Held by the product | There is a list of agents, models and systems |
| CM-8(1) | The list changes with each part that comes or goes | To be done by you |  |
| CM-8(3) | A program finds parts that should not be there | To be done by you |  |
| CM-9 | There is a plan for how settings and changes are managed | To be done by you |  |
| CM-10 | Software is used as its licence allows | To be done by you |  |
| CM-11 | People install only software that is allowed | To be done by you |  |
| CM-12 | You know where the information lies, and who gets at it | Held by the product | There is a list of agents, models and systems |
| CM-12(1) | A program helps to find where the information lies | To be done by you |  |
| CP-1 | There are written rules for emergencies, and somebody renews them | To be done by you |  |
| CP-2 | There is a plan for an emergency, with roles, order and times | To be done by you |  |
| CP-2(1) | The plan fits the other plans, such as that for incidents | To be done by you |  |
| CP-2(3) | The plan says when the important work goes on again | To be done by you |  |
| CP-2(8) | The plan names the parts without which nothing works | To be done by you |  |
| CP-3 | People learn what they have to do in an emergency | To be done by you |  |
| CP-4 | The plan is tried every year, and repaired | To be done by you | A restore was tried this quarter |
| CP-4(1) | Other teams take part when it is tried | To be done by you |  |
| CP-6 | Copies lie in a second place | To be done by you |  |
| CP-6(1) | The second place is so far away that the same disaster does not hit both | To be done by you |  |
| CP-6(3) | You get at the second place also when the region has a problem | To be done by you |  |
| CP-7 | The work can go on in a second place | To be done by you |  |
| CP-7(1) | This place is far enough from the first one | To be done by you |  |
| CP-7(2) | You get at this place also when the region has a problem | To be done by you |  |
| CP-7(3) | The contract gives you a place before others | To be done by you |  |
| CP-8 | There is a second line for telephone and network | Not touched |  |
| CP-8(1) | The contract gives your lines a place before others | Not touched |  |
| CP-8(2) | The second line does not share its weak spot with the first one | Not touched |  |
| CP-9 | Copies of the data, the system and its papers are made every day | To be done by you |  |
| CP-9(1) | Copies are tried, whether they can be read and are complete | To be done by you | A restore was tried this quarter |
| CP-9(8) | Copies are encrypted | To be done by you |  |
| CP-10 | The system can be brought back to where it was | To be done by you | A restore was tried this quarter |
| CP-10(2) | Work that was cut off in the middle is finished or taken back | Held by the product | A fault does no harm |
| IA-1 | There are written rules about signing in, and somebody renews them | To be done by you |  |
| IA-2 | Everybody who works for you signs in with an account of their own | Held by the product | Everybody has a name of their own |
| IA-2(1) | Administrators sign in with a second factor | To be done by you | Everybody needs a second factor to sign in |
| IA-2(2) | Everybody else signs in with a second factor, too | To be done by you | Everybody needs a second factor to sign in |
| IA-2(5) | Whoever uses a shared account signs in with their own one first | Held by the product | Everybody has a name of their own |
| IA-2(6) | The second factor is a device of its own | To be done by you | Everybody needs a second factor to sign in |
| IA-2(8) | A sign-in that somebody has recorded cannot be used again | To be done by you | Everybody needs a second factor to sign in |
| IA-2(12) | The identity cards of the federal government are accepted | To be done by you | Everybody needs a second factor to sign in |
| IA-3 | Devices prove who they are before they connect | To be done by you |  |
| IA-4 | Each person and each program has a name, and no name is used twice | To be set | Keys that nobody uses are taken away; Everybody has a name of their own |
| IA-4(4) | The name shows whether somebody works for you or from outside | To be done by you |  |
| IA-5 | Passwords and keys are given out, changed and taken back by rules | To be set | Passwords of systems are changed; Access keys of programs end |
| IA-5(1) | Passwords are long, are none that are known, and are kept only as a digest | To be done by you |  |
| IA-5(2) | Certificates are looked at up to their root | To be done by you |  |
| IA-5(6) | Passwords and keys are protected as well as what they open | Held by the product | Passwords and keys are encrypted |
| IA-5(7) | No password and no key stands openly in a program or a file | Held by the product | No key reaches a model |
| IA-6 | A password that somebody types is not shown | To be done by you |  |
| IA-7 | The parts that encrypt a sign-in are approved ones | To be done by you |  |
| IA-8 | People from outside sign in with an account of their own | Held by the product | Everybody has a name of their own |
| IA-8(1) | The identity cards of other federal offices are accepted | To be done by you |  |
| IA-8(2) | Only sign-ins from outside that are approved are accepted | To be done by you |  |
| IA-8(4) | Sign-ins follow the profiles that are laid down for the government | To be done by you |  |
| IA-11 | People sign in again after a time, or before something important | To be set | Everybody signs in again after some hours |
| IA-12 | Before somebody gets an account it is proven who they are | To be done by you |  |
| IA-12(2) | They show a paper for it | To be done by you |  |
| IA-12(3) | Somebody looks whether the paper is real and belongs to them | To be done by you |  |
| IA-12(5) | A code to their address shows that it is theirs | To be done by you |  |
| IR-1 | There are written rules for incidents, and somebody renews them | To be done by you |  |
| IR-2 | People learn what they have to do in an incident | To be done by you |  |
| IR-3 | The plan for incidents is tried every year | To be done by you |  |
| IR-3(2) | Teams with other plans take part when it is tried | To be done by you |  |
| IR-4 | Incidents are noticed, stopped and repaired, and you learn from them | Held by the product | A person can stop it; There is a plan for an incident |
| IR-4(1) | A program helps with incidents | To be done by you |  |
| IR-5 | Each incident is written down and followed | To be done by you | There is a plan for an incident |
| IR-6 | Incidents are reported to those who have to know, in the time that is laid down | To be done by you | There is a plan for an incident |
| IR-6(1) | A program helps to report | To be done by you |  |
| IR-6(3) | Suppliers whose part was hit hear of it | To be done by you |  |
| IR-7 | Somebody helps the users in an incident | To be done by you |  |
| IR-7(1) | A program gives them information about it | To be done by you |  |
| IR-8 | There is a plan for incidents that everybody with a role in it has | To be done by you | There is a plan for an incident |
| IR-9 | When secret information gets into the wrong system, it is found, shut in and removed | To be done by you | There is a plan for an incident |
| IR-9(2) | People learn what to do then | To be done by you |  |
| IR-9(3) | The others can go on working meanwhile | To be done by you |  |
| IR-9(4) | Whoever saw it without the right to it is told what that means | To be done by you |  |
| MA-1 | There are written rules about the care of machines, and somebody renews them | Not touched |  |
| MA-2 | Work on machines is planned, approved and written down | Not touched |  |
| MA-3 | Tools for this work are approved and looked at | Not touched |  |
| MA-3(1) | Tools that somebody brings along are looked at | Not touched |  |
| MA-3(2) | Programs for this work are looked at for malware | Not touched |  |
| MA-3(3) | No machine leaves the building with information on it | Not touched |  |
| MA-4 | Work on machines from outside is approved, watched and ended | Not touched |  |
| MA-5 | Whoever works on machines may do so, or somebody stands beside them | Not touched |  |
| MA-5(1) | Whoever has not been looked at sees no information while they work | Not touched |  |
| MA-6 | Spare parts and help come in time | Not touched |  |
| MP-1 | There are written rules about paper, disks and sticks, and somebody renews them | Not touched |  |
| MP-2 | Only people who may get at paper, disks and sticks | Not touched |  |
| MP-3 | Paper, disks and sticks say how secret they are | Not touched |  |
| MP-4 | Paper, disks and sticks are locked away | Not touched |  |
| MP-5 | Paper, disks and sticks are protected on their way | Not touched |  |
| MP-6 | Paper, disks and sticks are cleaned or destroyed before somebody else gets them | Not touched |  |
| MP-7 | Some kinds of disks and sticks are not allowed | Not touched |  |
| PE-1 | There are written rules about buildings, and somebody renews them | Not touched |  |
| PE-2 | There is a list of who may enter the building | Not touched |  |
| PE-3 | Doors are guarded, and entries are written down | Not touched |  |
| PE-4 | Nobody gets at the cables | Not touched |  |
| PE-5 | Nobody reads along on screens and printers | Not touched |  |
| PE-6 | Somebody watches who enters the building | Not touched |  |
| PE-6(1) | There are alarms and cameras | Not touched |  |
| PE-8 | Visitors are written down | Not touched |  |
| PE-9 | Power lines are protected | Not touched |  |
| PE-10 | There is a switch that cuts the power in an emergency | Not touched |  |
| PE-11 | There is power for long enough to shut down safely | Not touched |  |
| PE-12 | There is light in an emergency | Not touched |  |
| PE-13 | Fire is noticed and put out | Not touched |  |
| PE-13(1) | The fire alarm calls the fire brigade by itself | Not touched |  |
| PE-13(2) | Fires are put out by themselves | Not touched |  |
| PE-14 | It is neither too warm nor too damp for the machines | Not touched |  |
| PE-15 | Water can be shut off | Not touched |  |
| PE-16 | What is brought in or taken away is written down | Not touched |  |
| PE-17 | Places where people work from outside are safe | Not touched |  |
| PL-1 | There are written rules about planning, and somebody renews them | To be done by you |  |
| PL-2 | There is a plan of the system that says how each control is met | To be done by you |  |
| PL-4 | Everybody signs the rules of behaviour before they get in | To be done by you |  |
| PL-4(1) | These rules say what may be written on social media and typed into other pages | To be done by you |  |
| PL-8 | It is written down how the system is built for security and privacy | To be done by you |  |
| PL-10 | It is chosen which list of controls holds | To be done by you |  |
| PL-11 | The list is fitted to the system, and each difference has a reason | To be done by you |  |
| PS-1 | There are written rules about people, and somebody renews them | To be done by you |  |
| PS-2 | It is decided for each position how much harm it could do | To be done by you |  |
| PS-3 | People are looked at before they get in | To be done by you |  |
| PS-3(3) | For special information people need a special permission | To be done by you |  |
| PS-4 | When somebody leaves, their access ends within an hour | To be done by you |  |
| PS-5 | When somebody changes their work, their rights change with it | To be done by you |  |
| PS-6 | People sign that they keep the rules | To be done by you |  |
| PS-7 | People of other companies follow the same rules | To be done by you |  |
| PS-8 | Whoever breaks the rules hears of it | To be done by you |  |
| PS-9 | Descriptions of positions say what belongs to them in security | To be done by you |  |
| RA-1 | There are written rules about risks, and somebody renews them | To be done by you |  |
| RA-2 | It is decided how much harm a loss of the information would do | To be done by you |  |
| RA-3 | It is written down what could go wrong, how likely it is and what it would do | To be done by you |  |
| RA-3(1) | This looks at suppliers, too | To be done by you |  |
| RA-5 | Weak spots are looked for every month, and repaired | To be done by you |  |
| RA-5(2) | The list of known weak spots is renewed before each look | To be done by you |  |
| RA-5(3) | It is known how far and how deep the look goes | To be done by you |  |
| RA-5(5) | The look has the rights that it needs | To be done by you |  |
| RA-5(11) | Everybody can report a weak spot to you | To be done by you |  |
| RA-7 | Something is done about each risk | To be done by you |  |
| RA-9 | The parts that matter most are known | To be done by you |  |
| SA-1 | There are written rules about buying, and somebody renews them | To be done by you |  |
| SA-2 | There is money for security in the budget | To be done by you |  |
| SA-3 | Security is a part of the life of a system from its beginning | To be done by you |  |
| SA-4 | Contracts say what a product has to do for security | To be done by you |  |
| SA-4(1) | The maker describes what the controls of a product do | To be done by you |  |
| SA-4(2) | The maker describes how they are built | To be done by you |  |
| SA-4(9) | The maker says which functions, ports and services a product needs | To be done by you |  |
| SA-4(10) | Products for federal identity cards are on the approved list | To be done by you |  |
| SA-5 | There are guides for administrators and for users | To be done by you |  |
| SA-8 | The system is built by known principles of security | To be done by you |  |
| SA-9 | Services of others keep the same controls, and somebody watches them | To be done by you | You know what your suppliers promise |
| SA-9(1) | Before a service is given to others, somebody looks at the risk and approves it | To be done by you |  |
| SA-9(2) | Others say which functions, ports and services they use | To be done by you | You know what your suppliers promise |
| SA-9(5) | It is laid down where data is stored and processed | To be done by you | You know what your suppliers promise |
| SA-10 | The maker knows and records each change of the product | To be done by you |  |
| SA-11 | The maker tests the product and repairs what is found | Held by the product | Every change is tested and approved |
| SA-11(1) | Programs look for mistakes in the source code | To be done by you |  |
| SA-11(2) | The maker thinks through how somebody could attack the product | To be done by you |  |
| SA-15 | The maker works by written rules and with known tools | To be done by you |  |
| SA-15(3) | The maker looks at which parts matter most | To be done by you |  |
| SA-22 | Nothing is used that its maker does not support any more | To be done by you |  |
| SC-1 | There are written rules about systems and lines, and somebody renews them | To be done by you |  |
| SC-2 | What users do is apart from what administrators do | Held by the product | Only people with a role get in |
| SC-4 | Nobody finds the leftovers of others in shared memory | Held by the product | Only people with a role get in |
| SC-5 | The system stands up to somebody who wants to overload it | To be set | There is a limit for what agents use |
| SC-7 | The border to the outside is watched and guarded | To be done by you |  |
| SC-7(3) | There are few ways in from outside | To be done by you |  |
| SC-7(4) | Each line to the outside follows rules, and exceptions end | To be done by you |  |
| SC-7(5) | What nobody has allowed is refused | To be set | Nexgile calls only the hosts that you name |
| SC-7(7) | Whoever works from outside has no second line open at the same time | Not touched |  |
| SC-7(8) | Traffic to the outside goes through a server that knows who it is | To be done by you |  |
| SC-7(12) | Machines have a guard of their own | To be done by you |  |
| SC-7(18) | When the guard fails, everything is shut and not open | To be done by you |  |
| SC-8 | What goes over a line cannot be read or changed | To be set | Every line is encrypted; Every line to a system is checked |
| SC-8(1) | Encryption does this | To be set | Every line is encrypted |
| SC-10 | A line is cut when it is over or when nothing happens on it | To be done by you |  |
| SC-12 | Keys are made, given out, kept and destroyed by rules | To be set | The key that encrypts is changed |
| SC-13 | Encryption uses modules that the government has validated | To be done by you |  |
| SC-15 | Cameras and microphones in meeting rooms cannot be switched on from outside | Not touched |  |
| SC-17 | Certificates come from somebody whom you trust | To be done by you |  |
| SC-18 | Programs that come with a page are allowed or refused by rules | To be done by you |  |
| SC-20 | Names of the internet are answered with a proof that the answer is right | Not touched |  |
| SC-21 | Such answers are checked | Not touched |  |
| SC-22 | There are two servers for names, apart from each other | Not touched |  |
| SC-23 | Nobody can take over the session of somebody else | Held by the product | Every line to a system is checked |
| SC-28 | Stored information is protected | Held by the product | Passwords and keys are encrypted |
| SC-28(1) | Stored information is encrypted | Held by the product | Passwords and keys are encrypted |
| SC-39 | Each program runs in a space of its own | To be done by you |  |
| SC-45 | The clocks of the systems agree | To be set | The clocks agree |
| SC-45(1) | They follow a clock that everybody trusts | To be done by you |  |
| SI-1 | There are written rules about mistakes in systems, and somebody renews them | To be done by you |  |
| SI-2 | Mistakes in systems are found, reported and repaired in time | To be done by you | The newest version is installed |
| SI-2(2) | A program shows which parts are not repaired yet | To be done by you |  |
| SI-2(3) | You measure how long a repair takes | To be done by you | The newest version is installed |
| SI-3 | Malware is looked for and kept out | To be set | A scanner looks at every file |
| SI-4 | The system is watched for attacks | To be done by you | Somebody reads the alerts |
| SI-4(1) | What watches the parts works as one system | To be done by you |  |
| SI-4(2) | A program looks at it at once | To be done by you |  |
| SI-4(4) | What comes in and what goes out is watched for strange traffic | To be done by you |  |
| SI-4(5) | Somebody is told when something looks like an attack | To be set | Somebody is told when something is wrong |
| SI-4(16) | What several watchers have seen is put together | To be set | The record goes to your own log system |
| SI-4(18) | Somebody or something notices when much data flows out | To be done by you |  |
| SI-4(23) | Machines are watched one by one | To be done by you |  |
| SI-5 | You get warnings of the authorities and act on them | To be done by you |  |
| SI-6 | The system tests its own controls, and tells when one fails | To be done by you |  |
| SI-7 | Changes of programs that nobody has allowed are found | Held by the product | Only signed versions run |
| SI-7(1) | This is looked at each time a program starts | Held by the product | Only signed versions run |
| SI-7(7) | Such a find is treated as an incident | To be done by you |  |
| SI-8 | Unwanted mail is kept out | Not touched |  |
| SI-8(2) | This protection renews itself | Not touched |  |
| SI-10 | What comes in is checked, whether it fits | Held by the product | What comes in is checked first; Orders in a text do nothing |
| SI-11 | Messages about mistakes help the user and tell an attacker nothing | To be done by you |  |
| SI-12 | Information is kept and deleted as the laws say | To be set | The record stays long enough |
| SI-16 | Memory is protected, so that nobody runs their own program in it | To be done by you |  |
| SR-1 | There are written rules about suppliers, and somebody renews them | To be done by you |  |
| SR-2 | There is a plan for the risks that come with suppliers | To be done by you |  |
| SR-2(1) | A team looks after them | To be done by you |  |
| SR-3 | Weak spots at suppliers are looked for, and something is done about them | To be done by you |  |
| SR-5 | You buy in ways that make it hard to slip you something false | To be done by you |  |
| SR-6 | Suppliers are looked at every year | To be done by you | You know what your suppliers promise |
| SR-8 | Suppliers have agreed to tell you when something happened to them | To be done by you |  |
| SR-10 | Parts are looked at for signs that somebody has changed them | To be done by you |  |
| SR-11 | What is false or was changed is noticed before it is used | Held by the product | Only signed versions run |
| SR-11(1) | People learn how to notice false parts | Not touched |  |
| SR-11(2) | Parts that were away for a repair are watched | Not touched |  |
| SR-12 | Parts and papers are destroyed safely | Not touched |  |
<!-- end -->

## MAS

Out of [the guidelines of the authority](https://www.mas.gov.sg/regulation/guidelines). `TRM`: Technology Risk Management, by section. `OUT`: Outsourcing for banks, by paragraph. `FEAT`: the fourteen principles. `AI`: Artificial Intelligence Risk Management, by
paragraph.

<!-- points: mas -->
143 points: 26 held by the product, 15 to be set, 96 to be done by you, 6 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| TRM-3.1 | The board and the management know the risks of technology and answer for them | To be done by you |  |
| TRM-3.2 | There are written rules for technology, and somebody looks whether they are kept | To be done by you |  |
| TRM-3.3 | There is a list of information and systems, each with an owner and a class | Held by the product | There is a list of agents, models and systems |
| TRM-3.4 | Before a supplier gets access, you look at what could go wrong | To be done by you | You know what your suppliers promise |
| TRM-3.5 | People in technology have the skills for it, and their past was looked at | To be done by you |  |
| TRM-3.6 | Everybody is trained in security once a year, the board too | To be done by you |  |
| TRM-4.1 | There is a way to handle the risks of technology, and each risk has an owner | To be done by you |  |
| TRM-4.2 | You know what threatens each system | To be done by you |  |
| TRM-4.3 | You know how likely each threat is, and what it would do | To be done by you |  |
| TRM-4.4 | Each risk is made smaller, is insured or is accepted by somebody who may | To be done by you |  |
| TRM-4.5 | A list of the risks is kept, and the management reads it | To be done by you |  |
| TRM-5.1 | Projects follow one way, with a plan and with roles | To be done by you |  |
| TRM-5.2 | A group with the business in it watches over large projects | To be done by you |  |
| TRM-5.3 | Whoever sells you software is looked at first, and its source code is within reach if they give up | To be done by you |  |
| TRM-5.4 | Security is part of every step, from the first idea to the end of a system | To be done by you |  |
| TRM-5.5 | What a system has to do, and how safe it has to be, is written down before it is built | To be done by you |  |
| TRM-5.6 | The design is looked at, and changes of it are approved | To be done by you |  |
| TRM-5.7 | A system is tested before its use, apart from the real one and its data | Held by the product | Tests never touch real work |
| TRM-5.8 | Somebody looks at the quality of the work in each project | To be done by you |  |
| TRM-6.1 | Source code is written by rules of security, reviewed and tested | Held by the product | Tests never touch real work |
| TRM-6.2 | Security is part of quick ways of building, too | To be done by you |  |
| TRM-6.3 | Building, testing and running are automatic, and the duties stay apart | To be done by you |  |
| TRM-6.4 | Interfaces for others are signed in to, limited, watched and tested | Held by the product | An agent can do only what its package says |
| TRM-6.5 | What people build by themselves, such as spreadsheets and macros, is known and looked at | To be done by you |  |
| TRM-7.1 | Technology is run by one set of rules | To be done by you |  |
| TRM-7.2 | There is a list of all machines and programs with their settings | Held by the product | There is a list of agents, models and systems |
| TRM-7.3 | Nothing runs that its maker does not support any more | To be done by you | The newest version is installed |
| TRM-7.4 | Patches are tested, and installed in the time that fits their weight | To be done by you | The newest version is installed |
| TRM-7.5 | Changes are looked at, tested, approved and can be taken back | Held by the product | Every change of a setting is recorded; Every change is tested and approved |
| TRM-7.6 | What is built and what is brought into use are the work of different people, and nothing gets lost between | Held by the product | Every change is tested and approved; Only signed versions run |
| TRM-7.7 | Incidents are handled by their weight, and those who have to know are told | To be set | Somebody is told when something is wrong; There is a plan for an incident |
| TRM-7.8 | The cause of each problem is looked for, so that it does not come back | To be done by you | Somebody reads the alerts |
| TRM-8.1 | Important systems have no single part that stops everything | To be set | A fault does no harm; There is a limit for what agents use |
| TRM-8.2 | It is written down how quickly each system has to be back, and with how much loss | To be done by you |  |
| TRM-8.3 | The plan for a disaster is tried once a year at least | To be done by you | A restore was tried this quarter |
| TRM-8.4 | Copies are made, encrypted, kept elsewhere and tried | To be set | A restore was tried this quarter; The signed lists are copied elsewhere |
| TRM-8.5 | A data centre stands up to fire, heat, water and loss of power | Not touched |  |
| TRM-9.1 | People get only the rights that they need, somebody looks at them, and they go when a person leaves | To be set | An agent can do only what its package says; Only people with a role get in; Everybody has a name of their own; Every role has somebody who gave it; Somebody looks at all roles twice a year; Rights that nobody uses are taken away; Whoever checks does not also act |
| TRM-9.2 | Rights of administrators are few, need a second factor, and are recorded | To be set | Every change of a setting is recorded; Nobody is the only administrator; Everybody needs a second factor to sign in |
| TRM-9.3 | Work from outside needs a second factor and an encrypted line | To be set | Everybody needs a second factor to sign in; Everybody signs in again after some hours |
| TRM-10.1 | Encryption uses known methods with keys that are long enough | To be set | Every line is encrypted |
| TRM-10.2 | Keys are made, kept, changed and destroyed by rules | To be set | Passwords and keys are encrypted; The key that encrypts is changed |
| TRM-11.1 | Data is protected where it lies, on its way, and where it is used, and is deleted for good | To be set | Passwords and keys are encrypted; Every line is encrypted; No model reads more than it needs; What leaves is looked at |
| TRM-11.2 | Networks are divided, and only the traffic that is needed goes through | To be set | Every line to a system is checked; Nexgile calls only the hosts that you name |
| TRM-11.3 | Machines are set up safely, looked at for that, and protected against malware | To be set | A scanner looks at every file |
| TRM-11.4 | The layer under virtual machines is protected | Not touched |  |
| TRM-11.5 | Cameras, printers and other small devices are known and stand in a network of their own | Not touched |  |
| TRM-12.1 | You learn of new threats, and share what you know with others | To be done by you |  |
| TRM-12.2 | Somebody or something notices what is strange, and the logs are kept safe for it | To be set | Somebody is told when something is wrong; Somebody reads the alerts; Orders in a text do nothing; The record goes to your own log system; Nobody changes the record unseen; The record stays long enough |
| TRM-12.3 | There is a plan for an attack, with who does what and whom to tell | To be done by you | There is a plan for an incident |
| TRM-13.1 | Weak spots are looked for all the time | To be done by you |  |
| TRM-13.2 | Somebody attacks your systems on your order, once a year for those on the internet | To be done by you |  |
| TRM-13.3 | Attacks are played through, with the management too | To be done by you |  |
| TRM-13.4 | A team acts like a real attacker, and tries how good your defence is | To be done by you |  |
| TRM-13.5 | These exercises follow what real attackers do | To be done by you |  |
| TRM-13.6 | What they find is repaired, in the time that fits its weight | To be done by you |  |
| TRM-14.1 | Services for customers on the internet are protected, and false pages and apps are looked for | To be done by you |  |
| TRM-14.2 | Customers sign in with two factors, and sign what is risky | Held by the product | A second person says yes |
| TRM-14.3 | Somebody or something notices strange payments and stops them | To be done by you |  |
| TRM-14.4 | Customers know how to protect themselves, and hear of new tricks | To be done by you |  |
| TRM-15.1 | Auditors who know technology look at all of this | Held by the product | An auditor reads and changes nothing |
| TRM-A | Applications are tested in several ways: their code, while they run, and with strange input | To be done by you |  |
| TRM-B | Devices that people bring along are protected or kept out | Not touched |  |
| TRM-C | Apps for phones protect their keys, their memory and what they show | Not touched |  |
| OUT-2.1 | You can show the authority that you follow these guidelines | To be done by you |  |
| OUT-2.2 | The authority hears at once when an outsourced service fails for long or loses data of customers | To be done by you | There is a plan for an incident |
| OUT-3.1 | The board and the management stay responsible for what others do for you | To be done by you |  |
| OUT-3.2 | Before something is given to others you look at what could go wrong, and again from time to time | To be done by you |  |
| OUT-3.3 | You look at a supplier before the contract and after: money, skills, security, people | To be done by you | You know what your suppliers promise |
| OUT-3.4 | The contract says what is done, how safe, who may look, and how it ends with all data deleted | To be done by you | You know what your suppliers promise |
| OUT-3.5 | A supplier of your supplier needs your yes and keeps the same rules | To be done by you | You know what your suppliers promise |
| OUT-3.6 | A supplier sees only the data of customers that it needs, and you look whether it stays there | Held by the product | Only people with a role get in; No model reads more than it needs |
| OUT-3.7 | You can go on when a supplier fails, and you have tried it | To be done by you | You can leave a supplier |
| OUT-3.8 | There is a register of everything that others do for you, and somebody watches it | To be done by you |  |
| OUT-3.9 | You, your auditors and the authority may look at the supplier and at its suppliers | Held by the product | An auditor reads and changes nothing |
| OUT-3.10 | You know the risks of the country in which the work is done, and get at your data at any time | To be done by you | You know in which country the data lies |
| OUT-3.11 | A company of your own group is a supplier like any other | To be done by you |  |
| OUT-3.12 | Your auditors from outside do not do the audit from inside as well | Not touched |  |
| OUT-A2 | For services in the cloud you know where the data lies and how it is kept apart from that of others | To be done by you | You know in which country the data lies |
| FEAT-1 | No group of people is worse off by decisions of a machine, unless there is a good reason | To be done by you | Groups of people are treated alike |
| FEAT-2 | Personal attributes are used in such a decision only with a good reason | To be done by you | Groups of people are treated alike |
| FEAT-3 | Data and models are looked at from time to time for errors and for bias that nobody meant | To be done by you | Groups of people are treated alike |
| FEAT-4 | Decisions are looked at from time to time, whether they are as they were meant | To be done by you | Somebody reads the alerts |
| FEAT-5 | The use of AI fits what the company stands for | To be done by you |  |
| FEAT-6 | A decision of a machine has to be as ethical as one of a person, at least | To be done by you |  |
| FEAT-7 | Somebody who may do so has approved that a machine takes part in decisions | Held by the product | Every change is tested and approved |
| FEAT-8 | You answer for models that you have bought like for your own | To be done by you | You know what your suppliers promise |
| FEAT-9 | The management and the board know where AI is used | To be done by you |  |
| FEAT-10 | People can ask about a decision about them, object to it and have it looked at again | To be done by you | People can ask a person to decide |
| FEAT-11 | What the person adds and what is confirmed counts when it is looked at again | To be done by you | People can ask a person to decide |
| FEAT-12 | People are told that AI takes part in decisions about them | To be done by you | People know that a machine takes part |
| FEAT-13 | Whoever asks learns which of their data was used and how it changed the decision | Held by the product | Everything is recorded; A decision can be explained |
| FEAT-14 | Whoever asks learns what the decision can mean for them | Held by the product | A decision can be explained |
| AI-1.7 | The rules for AI are looked at again when AI changes | To be done by you |  |
| AI-2.5 | Also where AI can do little harm there are rules: who answers, for what it may be used, and with which tools | To be done by you |  |
| AI-3.1 | The board and the management set up how the risks of AI are handled | To be done by you |  |
| AI-3.2 | The rules that you have for risks cover those of AI too | To be done by you |  |
| AI-3.3 | Everywhere in the company the same rules hold, and it is clear who does what | To be done by you |  |
| AI-3.4 | The board approves the rules, says how much risk is fine, and understands enough of AI for that | To be done by you |  |
| AI-3.5 | The management puts the rules to work, looks at them, and gives money and people for them | To be done by you |  |
| AI-3.6 | The management in Singapore answers for it, also when the group has made the rules | To be done by you |  |
| AI-4.1 | AI is found, listed and weighed by one way | To be done by you |  |
| AI-4.2 | You know everywhere where AI is used, also inside of what you buy | Held by the product | There is a list of agents, models and systems |
| AI-4.3 | One team watches over this and has the last word on what is AI | To be done by you |  |
| AI-4.4 | AI that nobody knows of is so little that you can bear it | To be done by you |  |
| AI-4.5 | There is a list of all AI, and it is right | Held by the product | There is a list of agents, models and systems |
| AI-4.6 | The list leads to your other lists, such as those of systems and suppliers | To be done by you |  |
| AI-4.7 | The list says for each what it is for, which data and models it uses, who answers for it and how risky it is | Held by the product | There is a list of agents, models and systems |
| AI-4.8 | The list itself is looked at when there are new kinds of AI | To be done by you |  |
| AI-4.9 | One team answers for the list | To be done by you |  |
| AI-4.10 | How risky an AI is, is worked out in the same way everywhere | To be done by you |  |
| AI-4.11 | The risk is weighed before and after what you do against it, and what is left is small enough | To be done by you |  |
| AI-4.12 | It counts what an error would do, how complicated the AI is, and how much people rely on it | To be done by you |  |
| AI-4.13 | One team approves how risky each AI is | To be done by you |  |
| AI-5.1 | There are rules for the whole life of an AI, and it is clear who does what | To be done by you |  |
| AI-5.2 | The rules are as strict as the risk is great, also when a supplier says little | To be done by you |  |
| AI-5.3 | For a risky AI there is a way to go on without it, and a switch that stops it, and both were tried | Held by the product | A person can stop it |
| AI-5.4 | The data is good, fits the people it is about, is safe, and you know where it comes from | Held by the product | No model reads more than it needs |
| AI-5.5 | It can be seen and explained how the AI comes to its results | Held by the product | A decision can be explained |
| AI-5.6 | The more it matters for customers, the more they are told about the AI | To be done by you | People know that a machine takes part |
| AI-5.7 | You have said what is fair, and look for bias that does harm | To be done by you | Groups of people are treated alike |
| AI-5.8 | You look whether it is fair, write it down, and do something about what you find | To be done by you | Groups of people are treated alike |
| AI-5.9 | People watch over the AI, know how to do it, and do not simply believe it | Held by the product | People can ask a person to decide; A second person says yes |
| AI-5.10 | AI of others goes through the same tests before its use | To be done by you | You know what your suppliers promise |
| AI-5.11 | You answer for AI of others, and know what to do when it changes or goes away | To be done by you | You know what your suppliers promise; You can leave a supplier |
| AI-5.12 | It is written down why this AI was chosen, and not a simpler one | To be done by you |  |
| AI-5.13 | New kinds of AI are used when what they bring is worth the new risks | To be done by you |  |
| AI-5.14 | An AI is tested before its use, and it is written down how good it has to be | Held by the product | Every change is tested and approved |
| AI-5.15 | There are guardrails, and it was tried how an agent can go wrong | Held by the product | An agent can do only what its package says; Orders in a text do nothing |
| AI-5.16 | The AI is protected against attacks like any other system, and against those that only AI has | Held by the product | Orders in a text do nothing |
| AI-5.17 | It is written down how the AI was made, so that somebody else could do it again and audit it | To be set | The record stays long enough; Everything is recorded |
| AI-5.18 | Somebody who has not built it looks at it before its use | Held by the product | Every change is tested and approved |
| AI-5.19 | A risky AI is checked by a team of its own, in all points that the guidelines name | To be done by you |  |
| AI-5.20 | For others it is enough that one other person looks at it and writes it down | To be done by you |  |
| AI-5.21 | What they find goes to those who approve, and is repaired | To be done by you |  |
| AI-5.22 | Security is looked at before an AI is used for real | To be done by you |  |
| AI-5.23 | An AI is watched while it works, and there is a switch that stops a risky one | To be set | Somebody is told when something is wrong; Somebody reads the alerts; A person can stop it |
| AI-5.24 | It is checked again from time to time, and after an incident or a great change | To be done by you |  |
| AI-5.25 | Changes have versions, are approved and can be taken back, also those that a supplier makes | Held by the product | Every change is tested and approved |
| AI-5.26 | It is clear how an AI is taken out of use | To be done by you |  |
| AI-6.1 | There are enough people who understand AI, and enough machines and money | To be done by you |  |
| AI-6.2 | What people learn about AI is renewed when AI changes | To be done by you |  |
| AI-6.3 | The machines, networks and data lines are strong enough for the AI | To be set | There is a limit for what agents use |
<!-- end -->

## PDPA Singapore

The sections of [the act](https://sso.agc.gov.sg/Act/PDPA2012) that ask an organisation for something, with those about calls and messages for advertising.

<!-- points: pdpa-sg -->
31 points: 6 held by the product, 4 to be set, 16 to be done by you, 5 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| 11 | You answer for the data that you have, and somebody with a public address is responsible for it | To be done by you | Somebody answers for the data |
| 12 | There are rules for data, everybody who works for you knows them, and people can complain | To be done by you | Somebody answers for the data |
| 13 | Data is collected, used and passed on only with a yes, or where a law allows it | To be done by you | Data is used only for what people were told |
| 14 | The person was told the purpose before the yes, and the yes was not forced or got by a trick | To be done by you | People are told before their data is collected |
| 15 | Somebody who gives their data for a clear purpose has said yes to that purpose | To be done by you |  |
| 15A | Whoever was told and did not say no in time has said yes, when you have looked at what it could do to them | To be done by you | People are told before their data is collected |
| 16 | A person can take the yes back, and you and your suppliers stop | Held by the product | Each request of a person is followed to its end; People are deleted when they ask |
| 17 | Without a yes only what the schedules of the act list, such as an emergency or a good reason that was weighed | To be done by you |  |
| 18 | Data is used only for what a sensible person would find right, and what the person was told | Held by the product | People are told before their data is collected; Data is used only for what people were told; No model reads more than it needs |
| 19 | Data from before July 2014 may still be used for what it was collected for | Not touched |  |
| 20 | People are told the purpose, and who can answer their questions | To be done by you | People are told before their data is collected |
| 21 | Whoever asks learns which data you have about them, and how it was used in the last year | To be set | Each request of a person is followed to its end; Requests are answered in time; Nobody gets or deletes data before it is clear who asks; People get what is kept about them |
| 22 | Wrong data is corrected, and everybody who got it in the last year is told | To be set | Each request of a person is followed to its end; Requests are answered in time |
| 22A | A copy of what you refuse to show is kept for 30 days, so that somebody can look at the refusal | Held by the product | Each request of a person is followed to its end |
| 23 | Data is right and complete when it decides about somebody or goes to others | Held by the product | What comes in is checked first |
| 24 | Data is protected against everybody who should not have it | To be set | No model reads more than it needs; What leaves is looked at; No key reaches a model; Only people with a role get in; Passwords and keys are encrypted; Every line is encrypted; Orders in a text do nothing; You know what your suppliers promise |
| 25 | Data is deleted, or its names are, when nobody needs it any more | To be set | People are deleted when they ask; Nothing is kept for ever |
| 26 | Data leaves Singapore only when it is protected there as well | To be done by you | You know in which country the data lies; You know what your suppliers promise |
| 26C | When data may have been lost, you find out quickly how bad it is | To be done by you | There is a plan for an incident |
| 26D | The commission hears of it within three days, and the people when it can harm them or when they are 500 or more | To be done by you | There is a plan for an incident |
| 26E | Whoever works for an authority tells the authority at once | Not touched |  |
| 43 | Before you call or write to a number in Singapore to sell something, you look into the register | To be done by you |  |
| 43A | Whoever looks into the register for others gives a right answer | Not touched |  |
| 44 | A message to sell something says who sends it and how to reach them | To be done by you |  |
| 45 | A call to sell something does not hide its number | Not touched |  |
| 46 | Nobody has to agree to such messages to get something else | To be done by you |  |
| 47 | Who does not want such messages any more is left alone | To be done by you |  |
| 48B | No numbers are tried out or collected by programs to send messages to them | Not touched |  |
| 48D | Nobody who works for you passes data on without a right to it | Held by the product | What leaves is looked at; Only people with a role get in; Everything is recorded |
| 48E | Nobody who works for you uses data without a right to it | Held by the product | Everything is recorded |
| 48F | Nobody finds out again whom data without names is about | To be done by you |  |
<!-- end -->

## Privacy Act, Australia

Out of [the act](https://www.legislation.gov.au/C2004A03712/latest/text). `APP-6.1` is the first clause of the sixth principle, and `s26WH` a section of the act.

<!-- points: privacy-au -->
37 points: 15 held by the product, 4 to be set, 18 to be done by you, 0 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| APP-1.2 | You have rules and steps so that these principles are kept, and people can complain | To be done by you | Somebody answers for the data |
| APP-1.3 | You have a privacy policy that is clear and up to date, with everything that has to stand in it | To be done by you | People are told before their data is collected |
| APP-1.5 | Everybody can get the privacy policy without paying for it | To be done by you | People are told before their data is collected |
| APP-1.7 | When a program decides about people, or does a great part of it, your privacy policy says so | To be done by you | Your privacy policy says what programs decide |
| APP-1.8 | The policy names the data that such programs use, and which kinds of decisions they make alone or help with | To be done by you | Your privacy policy says what programs decide |
| APP-2.1 | People can deal with you without their name, or under another one, where that works | To be done by you |  |
| APP-3.1 | You collect only the data that you need for your work | To be done by you | Data is used only for what people were told |
| APP-3.3 | You collect data on health, origin, beliefs and the like only with a yes, or where a law allows it | To be done by you | Data is used only for what people were told |
| APP-3.5 | You collect data in a fair way that the law allows | To be done by you |  |
| APP-3.6 | You ask the person themselves, unless that does not work | To be done by you |  |
| APP-4.1 | When you get data that you did not ask for, you find out whether you may have it | To be done by you |  |
| APP-4.3 | Data that you may not have is destroyed, or its names are | Held by the product | People are deleted when they ask |
| APP-5.1 | People hear who collects their data, for what, and who gets it | To be done by you | People are told before their data is collected; People know that a machine takes part |
| APP-6.1 | You use and pass on data only for what it was collected for, or where a rule allows more | Held by the product | Only people with a role get in; What leaves is looked at; Data is used only for what people were told |
| APP-6.5 | You note it when data goes to the police or to another office of that kind | Held by the product | Everything is recorded |
| APP-7.1 | You use data for advertising only under the conditions of this principle | To be done by you |  |
| APP-7.6 | Whoever wants no advertising gets none, and hears where you have their data from | Held by the product | Each request of a person is followed to its end |
| APP-8.1 | Before data goes abroad you make sure that it is protected there as here | To be done by you | You know what your suppliers promise; You know in which country the data lies |
| s16C | You answer for what somebody abroad does with the data that you gave them | To be done by you | You know in which country the data lies |
| APP-9.1 | You do not use a number of the government, such as the one on a Medicare card, as your own number | Held by the product | No model reads more than it needs |
| APP-9.2 | You use and pass on such a number only where a rule allows it | Held by the product | No model reads more than it needs; What leaves is looked at |
| APP-10.1 | What you collect is right, complete and up to date | Held by the product | What comes in is checked first |
| APP-10.2 | What you use and pass on is right, complete, up to date and to the point | Held by the product | What comes in is checked first; A decision can be explained |
| APP-11.1 | Data is protected against misuse, loss, and everybody who has no right to it | To be set | Everything is recorded; Only people with a role get in; An agent can do only what its package says; Passwords and keys are encrypted; No key reaches a model; Orders in a text do nothing; Every line is encrypted |
| APP-11.2 | Data that nobody needs any more is destroyed, or its names are | To be set | People are deleted when they ask; Nothing is kept for ever |
| APP-12.1 | Whoever asks gets to see the data that you have about them | Held by the product | People get what is kept about them; Each request of a person is followed to its end; Nobody gets or deletes data before it is clear who asks |
| APP-12.4 | An office answers within 30 days, and a company in a time that is fair | To be set | Requests are answered in time |
| APP-12.9 | Whoever is refused gets the reason in writing, and hears where to complain | Held by the product | Each request of a person is followed to its end |
| APP-13.1 | Wrong data is put right, also when nobody has asked | Held by the product | Each request of a person is followed to its end |
| APP-13.2 | Those who got the wrong data hear of it when the person asks for that | Held by the product | Each request of a person is followed to its end |
| APP-13.4 | When you do not change something, the person can have their own words put beside it | Held by the product | Each request of a person is followed to its end |
| APP-13.5 | An office answers a wish for a change within 30 days, and nobody pays for it | To be set | Requests are answered in time |
| s17 | Tax file numbers are used, kept and destroyed as their own rule says | Held by the product | No model reads more than it needs; What leaves is looked at |
| s26WH | When data may have been lost, you find out within 30 days whether it can do grave harm | Held by the product | A person can stop it; There is a plan for an incident |
| s26WK | The commissioner gets a statement as soon as you know of such a loss | To be done by you | There is a plan for an incident |
| s26WL | The people themselves hear of it, or you publish it when you cannot reach them | To be done by you | There is a plan for an incident |
| s26WR | When the commissioner asks you to tell people, you do it | To be done by you | There is a plan for an incident |
<!-- end -->

## ISM

Out of [the manual](https://www.cyber.gov.au/ism), edition of December 2026. `ISM-2113` is the number of a control, and `Chapter-5` stands for all controls of the fifth chapter that touch no agent.

<!-- points: ism -->
163 points: 44 held by the product, 37 to be set, 75 to be done by you, 7 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| Chapter-1 | Roles: who answers for security, from the board to the owner of each system. 37 more controls | To be done by you |  |
| ISM-0027 | Somebody with the right for it has allowed the system to be used. For all but TOP SECRET | To be done by you |  |
| ISM-1968 | The Director-General of ASD has allowed the system to be used. Only for TOP SECRET | To be done by you |  |
| ISM-1203 | The threats and risks of each system are written down | To be done by you |  |
| ISM-1526 | The owner of a system watches how safe it is, all the time | To be done by you | Somebody reads the alerts |
| ISM-2021 | A system collects and keeps no more data than it needs | To be set | People are deleted when they ask; Nothing is kept for ever |
| Chapter-2 | Incidents: how they are found, told, handled, and kept in a register. 15 more controls | To be done by you |  |
| ISM-0123 | Whoever finds an incident tells the person responsible for security at once | To be done by you | There is a plan for an incident |
| ISM-0125 | There is a register of all incidents | To be done by you | There is a plan for an incident |
| ISM-0133 | When data has got to a wrong place, its owner hears of it and access is cut | Held by the product | A person can stop it; There is a plan for an incident |
| ISM-0140 | ASD hears of an incident as soon as possible | To be done by you | There is a plan for an incident |
| ISM-0576 | There are rules for handling incidents, and a plan that is kept up to date | To be done by you | There is a plan for an incident |
| ISM-1880 | Customers and the public hear in good time when data of customers was touched | To be done by you | There is a plan for an incident |
| Chapter-3 | Buying: which suppliers you take, and what stands in the contracts with them. 28 more controls | To be done by you |  |
| ISM-0072 | What a supplier has to do for the safety of data stands in the contract | To be done by you | You know what your suppliers promise |
| ISM-0141 | A supplier has to tell of an incident as soon as possible, and the contract says to whom | To be done by you | You know what your suppliers promise |
| ISM-1395 | Everybody who gets your data protects it well enough | To be done by you | You know what your suppliers promise |
| ISM-1529 | Only a cloud for you alone or for a closed group. For SECRET and TOP SECRET | To be done by you |  |
| ISM-1570 | The provider of a cloud service has an IRAP assessment after the newest manual. For all but TOP SECRET | To be done by you | You know what your suppliers promise |
| ISM-1571 | You have the right to check whether a supplier does what the contract says | To be done by you | You know what your suppliers promise |
| ISM-1572 | The contract says in which regions data is kept, worked on and sent | To be done by you | You know in which country the data lies |
| ISM-1573 | You can get at all logs about your data and your services | To be done by you | You know what your suppliers promise |
| ISM-1574 | You can take your data along to another provider without losing any | To be done by you | You can leave a supplier |
| ISM-1575 | A provider tells you a month before a service ends | To be done by you | You know what your suppliers promise; You can leave a supplier |
| ISM-1637 | There is a register of all cloud services that you use | To be done by you | You know what your suppliers promise |
| ISM-1793 | Whoever runs your systems has an IRAP assessment after the newest manual. For all but TOP SECRET | To be done by you | You know what your suppliers promise |
| ISM-2168 | The contract names the AI models of a service with their versions, and how early you hear of a change | Held by the product | There is a list of agents, models and systems; You know what your suppliers promise |
| Chapter-4 | Papers: the strategy and the plans that each system needs. 5 more controls | To be done by you |  |
| ISM-0041 | Each system has a security plan with its purpose, its boundary and the controls that hold for it | To be done by you |  |
| ISM-0043 | Each system has a plan for incidents | To be done by you | There is a plan for an incident |
| ISM-0912 | Each system has a plan for changes: how they are asked for, approved and written down | Held by the product | Every change of a setting is recorded; Every change is tested and approved |
| ISM-1163 | Each system has a plan for finding weak spots all the time and repairing them | To be done by you |  |
| ISM-1563 | After an assessment there is a report of the assessor | To be done by you |  |
| ISM-1564 | After an assessment there is a plan of what is repaired, and by when | To be done by you |  |
| Chapter-5 | Buildings: doors, locks and rooms for machines. 19 controls | Not touched |  |
| Chapter-6 | People: what everybody has to be taught, and what they may put on the internet. 15 more controls | To be done by you |  |
| ISM-0252 | People are taught about security each year | To be done by you |  |
| ISM-2074 | There are rules for how people may use AI | To be done by you |  |
| Chapter-7 | Cables: colours, labels, conduits and what they give off. 53 controls | Not touched |  |
| Chapter-8 | Telephones, video conferences and printers. 33 controls | Not touched |  |
| Chapter-9 | Phones and laptops, at home and on a journey. 51 controls | Not touched |  |
| Chapter-10 | Products with an official evaluation, and how they are delivered. 5 controls | Not touched |  |
| Chapter-11 | Machines: registers, labels, repairs, and what happens to them at the end. 35 controls | Not touched |  |
| Chapter-12 | Disks and memory sticks: labels, cleaning and destruction. 56 controls | Not touched |  |
| Chapter-13 | Hardening of operating systems, office programs, browsers and directories. 154 more controls | To be done by you |  |
| ISM-2112 | AI that works with classified data cannot get at public sources by itself. From OFFICIAL: Sensitive on | To be set | Nexgile calls only the hosts that you name; Each class of information has its own rules |
| ISM-2113 | A person agrees before AI does something sensitive or of great effect | Held by the product | A second person says yes; People can ask a person to decide |
| ISM-2114 | It is known how AI usually behaves, and somebody sees when it does not | To be set | Somebody is told when something is wrong; Somebody reads the alerts |
| ISM-2169 | AI is set up so that your data trains no model | To be done by you | Your data trains no model of others |
| ISM-1978 | What servers on the internet note about security goes to one place | To be set | The record goes to your own log system |
| ISM-1979 | What all other servers note about security goes to one place | To be set | The record goes to your own log system |
| Chapter-14 | Access: accounts, passwords, second factors and sessions. 89 more controls | To be done by you |  |
| ISM-0407 | It is written down who may get in, who agreed, and when | Held by the product | Every role has somebody who gave it |
| ISM-0414 | Everybody who uses a system can be told apart | Held by the product | Everybody has a name of their own |
| ISM-0415 | Accounts that several people share are rare, and it is still known who used them | Held by the product | Everybody has a name of their own |
| ISM-0405 | Somebody checks a wish for access when it is made for the first time | Held by the product | Every role has somebody who gave it |
| ISM-1852 | People can get at no more than their work needs | Held by the product | An agent can do only what its package says |
| ISM-1566 | What people do with their access is noted in one place | To be set | Everything is recorded; The record goes to your own log system |
| ISM-1507 | Somebody checks a wish for the rights of an administrator when it is made for the first time | Held by the product | Every role has somebody who gave it |
| ISM-1508 | Administrators have no more rights than their work needs | Held by the product | An agent can do only what its package says |
| ISM-1509 | What administrators do is noted in one place | To be set | Every change of a setting is recorded; The record goes to your own log system |
| ISM-1650 | Every change of accounts and groups of administrators is noted in one place | To be set | Every role has somebody who gave it; The record goes to your own log system |
| ISM-2133 | Each AI agent has an identity of its own, apart from people and from other agents | Held by the product | Everything is recorded; There is a list of agents, models and systems |
| ISM-2134 | There is a register of all AI agents, and somebody checks it | Held by the product | There is a list of agents, models and systems |
| ISM-2135 | The register says of each agent who owns it, what it is for, and what it can get at | Held by the product | There is a list of agents, models and systems |
| ISM-0430 | Whoever no longer needs access loses it on the same day | To be set | Whoever stays away loses their rights |
| ISM-1591 | Whoever does harm loses access as soon as it is seen | Held by the product | A person can stop it |
| ISM-1404 | Access that nobody has used for 45 days is switched off | To be set | Whoever stays away loses their rights |
| ISM-1648 | Rights of an administrator that nobody has used for 45 days are switched off | To be set | Whoever stays away loses their rights |
| ISM-1647 | Rights of an administrator end after 12 months, unless somebody looks at them again | To be done by you | Somebody looks at all roles twice a year |
| ISM-1546 | Nobody gets in without signing in | Held by the product | Everybody has a name of their own |
| ISM-0974 | Everybody signs in with a second factor | To be done by you | Everybody needs a second factor to sign in |
| ISM-1173 | Administrators sign in with a second factor | To be done by you | Everybody needs a second factor to sign in |
| ISM-1504 | Whoever gets at sensitive data over the internet signs in with a second factor | To be done by you | Everybody needs a second factor to sign in |
| ISM-1682 | The second factor cannot be taken by a false page | To be done by you | Everybody needs a second factor to sign in |
| ISM-0428 | A session is locked after 15 minutes without a person, and after 12 hours in any case | To be set | Everybody signs in again after some hours; Whoever does nothing signs in again |
| ISM-0853 | Sessions end at least once a day | To be set | Everybody signs in again after some hours |
| ISM-1402 | Passwords and keys that are stored are encrypted or cannot be read back | Held by the product | Passwords and keys are encrypted |
| ISM-1590 | A password is changed when somebody else may know it | To be done by you |  |
| ISM-2141 | Programs use keys that live for a short time | To be done by you |  |
| ISM-2142 | Keys of programs that stay are kept and managed in one place | Held by the product | Passwords and keys are encrypted |
| ISM-2143 | No two programs, and no test and real system, share a key | Held by the product | Tests never touch real work |
| ISM-2144 | The key of a program is changed when somebody else may know it | To be done by you |  |
| ISM-2145 | Passwords of people who do not need them any more stop working | To be set | Whoever stays away loses their rights |
| ISM-2146 | Keys of programs that nobody needs any more stop working | To be set | Keys that nobody uses are taken away |
| Chapter-15 | Running systems: weak spots, updates and copies for safety. 66 more controls | To be done by you |  |
| ISM-1511 | Data, programs and settings are copied, and the copies are kept | To be done by you |  |
| ISM-1515 | Somebody tries to restore a copy, to one common point in time | To be done by you | A restore was tried this quarter |
| ISM-2151 | Nobody can change or delete a copy before its time is over | To be done by you |  |
| ISM-2172 | There are rules for how weak spots are found and repaired | To be done by you | The newest version is installed |
| ISM-2183 | A weak spot that somebody uses against you is covered in an hour and repaired in a day | To be done by you | The newest version is installed |
| ISM-2185 | One with a known attack on an exposed system is covered in four hours and repaired in a day | To be done by you | The newest version is installed |
| ISM-2187 | A critical one on an exposed system is covered in four hours and repaired in two days | To be done by you | The newest version is installed |
| ISM-2188 | A critical one on any other system is repaired within seven days | To be done by you | The newest version is installed |
| ISM-2190 | Any other one is repaired within two weeks | To be done by you | The newest version is installed |
| Chapter-16 | Watching: logs in one place, what is read in them, and scans for weak spots. 24 more controls | To be done by you |  |
| ISM-0585 | A log says when, who, what and on which machine | Held by the product | Everything is recorded |
| ISM-0988 | All logs take their time from an exact clock, and several clocks agree | To be set | The clocks agree |
| ISM-1228 | Events are looked at in good time, so that an incident is seen | To be set | Somebody is told when something is wrong; Somebody reads the alerts |
| ISM-1405 | There is one place for all logs | To be set | The record goes to your own log system |
| ISM-1815 | Nobody can change or delete a log | To be set | Nobody changes the record unseen; The signed lists are copied elsewhere |
| ISM-1907 | Logs of servers inside your network are read in good time | To be done by you | Somebody reads the alerts |
| ISM-1959 | Logs have one form that programs can read | Held by the product | Everything is recorded |
| ISM-1983 | A log goes to the one place as soon as something happened | To be set | The record goes to your own log system |
| ISM-1984 | Logs are encrypted on their way | To be set | Every line is encrypted |
| ISM-1985 | Only people with the right for it read logs | Held by the product | An auditor reads and changes nothing |
| ISM-1988 | Logs stay for at least 12 months and can be searched | To be set | The record stays long enough |
| Chapter-17 | Software: how it is written, built, tested and delivered, also with AI in it. 104 more controls | To be done by you |  |
| ISM-0400 | Development, tests and real use are apart from each other | Held by the product | Tests never touch real work |
| ISM-0402 | Software is tested for weak spots before each release | To be done by you |  |
| ISM-1240 | Whatever comes from the internet is checked before it is used | Held by the product | What comes in is checked first |
| ISM-1276 | No question to a database is put together out of what somebody typed | Held by the product | What comes in is checked first |
| ISM-1419 | Software is changed only where it is developed | Held by the product | Every change is tested and approved |
| ISM-1420 | Real data is not used in tests, unless these are protected as well | Held by the product | Tests never touch real work |
| ISM-1817 | A program that wants data over the internet says who it is and has a right to it | Held by the product | Everybody has a name of their own; An agent can do only what its package says |
| ISM-1818 | A program that changes data over the internet says who it is and has a right to it | Held by the product | Everybody has a name of their own; An agent can do only what its package says |
| ISM-1910 | Calls of an interface over the internet are noted in one place | To be set | Everything is recorded; The record goes to your own log system |
| ISM-1911 | Software notes in one place what counts for security, and when it breaks down | To be set | The record goes to your own log system |
| ISM-1924 | Texts that want to mislead a model are found | Held by the product | Orders in a text do nothing |
| ISM-2016 | Whatever comes from your own network is checked before it is used | Held by the product | What comes in is checked first |
| ISM-2027 | A signature shows that nobody has changed the software | Held by the product | Only signed versions run |
| ISM-2059 | Only certain kinds of files are taken, and each is checked for malware first | To be set | A scanner looks at every file |
| ISM-2084 | There are papers about each AI model: what it is for, and its risks | To be done by you |  |
| ISM-2085 | Models are kept in a form that cannot run as a program | To be done by you |  |
| ISM-2086 | It is known where a model comes from, and that nobody has changed it | To be done by you |  |
| ISM-2089 | It is measured how well AI works, and somebody looks into what is strange | To be set | Somebody is told when something is wrong; Somebody reads the alerts |
| ISM-2090 | A model can be asked only so often in a time | To be set | There is a limit for what agents use |
| ISM-2091 | A model can use only so much | To be set | There is a limit for what agents use |
| ISM-2092 | What AI may do is set in fine steps | Held by the product | An agent can do only what its package says |
| ISM-2093 | Roles decide who gets at sensitive data through AI | Held by the product | Only people with a role get in |
| ISM-2094 | AI holds back sensitive data and answers that are not proper | Held by the product | No key reaches a model; No model reads more than it needs; What leaves is looked at |
| ISM-2103 | Data of yours trains no model, unless its owner has agreed | To be done by you | Your data trains no model of others |
| ISM-2123 | When a talk is deleted, everything that was asked and answered in it is deleted | To be set | People are deleted when they ask; Nothing is kept for ever |
| ISM-2156 | An agent has only the tools and rights that its task needs | Held by the product | An agent can do only what its package says |
| ISM-2157 | An agent can do for somebody only what both of them may do | To be done by you |  |
| ISM-2158 | What an agent reads from outside is never an order to it, and cannot change its rights | Held by the product | Orders in a text do nothing |
| ISM-2159 | Everything that an agent does, asks and answers is noted in one place | To be set | Everything is recorded; The record goes to your own log system |
| ISM-2222 | Somebody else looks at a change before it goes into a release | Held by the product | A second person says yes |
| ISM-2224 | Nobody puts their own change into use alone | Held by the product | A second person says yes |
| Chapter-18 | Databases: apart from other servers, with few rights, and with a log. 9 more controls | To be done by you |  |
| ISM-0393 | A database has the class of what is in it | To be set | Each class of information has its own rules |
| ISM-1255 | Whoever uses a database can do only what their work needs | Held by the product | An agent can do only what its package says |
| ISM-1268 | In a database people see only what they need to know | Held by the product | Only people with a role get in |
| ISM-1274 | What is in a real database is not used for tests, unless these are protected as well | Held by the product | Tests never touch real work |
| Chapter-19 | Mail: servers, signatures of a domain, filters and markings. 25 more controls | To be done by you |  |
| ISM-0270 | An email shows the highest class of its subject, its text and its files | To be done by you | What leaves shows its class as a word |
| Chapter-20 | Networks: how they are divided, encrypted and watched. 78 more controls | To be done by you |  |
| ISM-1181 | A network is divided by how much its parts count | To be done by you |  |
| ISM-1182 | Between parts of a network only the traffic that is needed goes through | To be set | Nexgile calls only the hosts that you name |
| ISM-1781 | All lines of a network are encrypted | To be set | Every line is encrypted |
| Chapter-21 | Encryption: which methods and protocols may be used, and how keys are kept. 68 more controls | To be done by you |  |
| ISM-0507 | There are rules for how keys are made, kept, changed and ended | To be set | The key that encrypts is changed |
| ISM-1139 | Only the newest TLS is used | To be done by you |  |
| ISM-1553 | TLS does not press data together | To be done by you |  |
| Chapter-22 | Gateways: what stands between two networks, and what it lets through. 60 more controls | To be done by you |  |
| ISM-0651 | A file that is harmful or cannot be looked at is stopped | To be set | A scanner looks at every file |
| ISM-0659 | Files that come in or go out are looked at | To be set | A scanner looks at every file |
| ISM-1288 | Files are looked at by more than one scanner for malware | To be done by you |  |
| Chapter-23 | Moving data from one system to another by hand. 10 more controls | To be done by you |  |
| ISM-0657 | Data that is brought in by hand is scanned for malware | To be set | A scanner looks at every file |
| ISM-0661 | Whoever moves data answers for it | Held by the product | Everybody has a name of their own |
| ISM-0664 | Somebody who is trusted looks at data before it leaves. For SECRET and TOP SECRET | To be done by you |  |
| ISM-1586 | All data that comes in or goes out stands in a log | Held by the product | Everything is recorded |
<!-- end -->

## PSPF

Out of [the framework](https://www.protectivesecurity.gov.au/pspf-annual-release), Release 2026. `PSPF-0062` is the number of a requirement, and `Part-16` stands for all requirements of the sixteenth part.

<!-- points: pspf -->
74 points: 7 held by the product, 9 to be set, 50 to be done by you, 8 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| Part-1 | What the whole government does: departments, authorities and those who work for others. 5 requirements | Not touched |  |
| Part-2 | Who answers for security, and which people it needs. 12 requirements | To be done by you |  |
| Part-3 | The plan for security, training, incidents and what is learned from them. 12 more requirements | To be done by you |  |
| PSPF-0026 | There are rules for how incidents are handled | To be done by you | There is a plan for an incident |
| PSPF-0028 | Grave incidents are told to the right authority in time | To be done by you | There is a plan for an incident |
| Part-4 | The reports on security that go to the government each year. 5 requirements | To be done by you |  |
| Part-5 | Which risks you take, who decides it, and how they are written down. 3 requirements | To be done by you |  |
| Part-6 | Risks that come with suppliers, from the choice to the end of the contract. 5 more requirements | To be done by you |  |
| PSPF-0040 | The contract says what a supplier has to do for security | To be done by you | You know what your suppliers promise |
| PSPF-0041 | You check that suppliers do what the framework asks | To be done by you | You know what your suppliers promise |
| PSPF-0042 | A supplier has to tell you of each incident | To be done by you | You know what your suppliers promise |
| PSPF-0043 | A supplier in the government gives you the report of its IRAP assessment | To be done by you | You know what your suppliers promise |
| PSPF-0046 | You know which suppliers belong to somebody abroad | To be done by you | You know what your suppliers promise; You know in which country the data lies |
| Part-7 | Other states and people inside who want to harm you. 4 requirements | To be done by you |  |
| Part-8 | What happens in an emergency, and how work goes on. 6 requirements | To be done by you |  |
| PSPF-0058 | Only whoever wrote something may change its class | Held by the product | A lower class needs a second person and a reason; Somebody looks at all roles twice a year |
| PSPF-0059 | Whoever writes something thinks about the harm when others read it, and sets the class | To be done by you |  |
| PSPF-0060 | The class is as low as it can be | To be done by you |  |
| PSPF-0061 | Each text with a class shows it as a word | To be set | Each class of information has its own rules; What leaves shows its class as a word |
| PSPF-0062 | Each class is protected as its table says | To be set | Each class of information has its own rules |
| PSPF-0063 | What has a caveat is handled as its owner asks | To be done by you |  |
| PSPF-0064 | A caveat never stands without a class | To be done by you |  |
| PSPF-0065 | Accountable material has numbers on its pages | To be done by you |  |
| PSPF-0066 | Accountable material is handled as its owner asks | To be done by you |  |
| PSPF-0067 | A mail between offices shows its class as the standard for mail says | To be done by you | What leaves shows its class as a word |
| PSPF-0068 | A system stores the class beside each piece of information | To be set | Each class of information has its own rules |
| PSPF-0069 | A system can store who may use a piece of information | To be done by you |  |
| PSPF-0070 | Classified matters are talked about only in places that are approved | To be done by you |  |
| PSPF-0071 | What you hold is protected as much as it is worth | Held by the product | Only people with a role get in; An agent can do only what its package says |
| PSPF-0072 | There is a register of everything TOP SECRET and of accountable material | To be done by you |  |
| PSPF-0073 | Information is destroyed as the rules for records say | To be set | People are deleted when they ask; Nothing is kept for ever |
| PSPF-0074 | Classified information is destroyed when its time is over | To be set | People are deleted when they ask; Nothing is kept for ever |
| PSPF-0075 | Others get classified information only when they are cleared and need to know it | To be set | Each class of information has its own rules |
| PSPF-0076 | The agreement between the Commonwealth, the states and the territories holds when they share | To be done by you |  |
| PSPF-0077 | A contract is there before somebody outside of the government gets classified information | To be done by you | You know what your suppliers promise |
| PSPF-0078 | What Australia has agreed with other states is kept | To be done by you |  |
| PSPF-0079 | Another state gets classified information only when a law or an agreement protects it | To be done by you | You know in which country the data lies |
| PSPF-0080 | What is marked AUSTEO never goes to somebody who is no citizen | To be done by you |  |
| PSPF-0081 | What is marked AGAO goes to nobody outside of the offices that may have it | To be done by you |  |
| PSPF-0082 | Information of another state is protected as the agreement with it says | To be done by you |  |
| PSPF-0083 | A company abroad gets classified information only when a law or an agreement protects it | To be done by you | You know in which country the data lies |
| Part-13 | Technology from its choice to its end: who allows a system to be used. 10 more requirements | To be done by you |  |
| PSPF-0084 | The principles of the ISM hold for the whole life of a system | To be done by you |  |
| PSPF-0085 | The controls of the ISM are chosen by risk | To be done by you |  |
| PSPF-0086 | Somebody with the right for it allows each system before it holds real data | To be done by you |  |
| PSPF-0088 | A system is allowed for the highest class that it will hold | To be done by you | The system is allowed for the highest class in it |
| PSPF-0089 | There is a register of all systems that are allowed, with who allowed them | Held by the product | There is a list of agents, models and systems |
| PSPF-0090 | A system is looked at again after a great change | Held by the product | Every change is tested and approved |
| PSPF-0221 | The technology standard of the Commonwealth holds for systems up to SECRET | To be done by you |  |
| Part-14 | The strategy against attacks, and the eight measures that count most. 5 more requirements | To be done by you |  |
| PSPF-0099 | Programs are updated in time | To be done by you | The newest version is installed |
| PSPF-0100 | Operating systems are updated in time | To be done by you |  |
| PSPF-0101 | People sign in with a second factor | To be done by you | Everybody needs a second factor to sign in |
| PSPF-0102 | Few people have the rights of an administrator, and only for what they need | Held by the product | An agent can do only what its package says; Somebody looks at all roles twice a year |
| PSPF-0103 | Only programs that are approved can run | To be done by you |  |
| PSPF-0106 | Copies are made often, and somebody tries to restore them | To be done by you | A restore was tried this quarter |
| Part-15 | Clouds, data centres, gateways and services against attacks. 7 more requirements | To be done by you |  |
| PSPF-0109 | Only clouds are used that had an IRAP assessment in the last 24 months | To be done by you | You know what your suppliers promise |
| PSPF-0110 | You read what the assessors found, and act on it | To be done by you |  |
| PSPF-0111 | Classified data lies only in a cloud or a data centre with the certificate for it | To be done by you | You know what your suppliers promise |
| PSPF-0214 | A gateway protects every system with information of the government | To be set | Nexgile calls only the hosts that you name |
| Part-16 | Whom you take on, and what is checked before. 5 requirements | Not touched |  |
| Part-17 | Who gets access for a time or for ever, also from outside of the office. 16 more requirements | To be done by you |  |
| PSPF-0129 | People get at the information that they need for their work | Held by the product | Only people with a role get in |
| PSPF-0130 | It is decided who gets at which system, also from outside | Held by the product | Every role has somebody who gave it; An agent can do only what its package says |
| PSPF-0131 | Only people who need to know get at classified information | To be set | Each class of information has its own rules |
| Part-18 | Clearances: who gives them, and who can get one. 14 requirements | Not touched |  |
| Part-19 | How a person is looked at before they get a clearance. 8 requirements | Not touched |  |
| Part-20 | How somebody with a clearance is looked at again. 20 requirements | Not touched |  |
| Part-21 | What happens when somebody leaves. 7 more requirements | To be done by you |  |
| PSPF-0186 | Whoever leaves loses all access | To be set | Whoever stays away loses their rights |
| Part-22 | Buildings from the plan to daily use. 7 requirements | Not touched |  |
| Part-23 | Zones in a building, and who approves them. 4 requirements | Not touched |  |
| Part-24 | Doors, locks, guards, alarms and safes. 11 requirements | Not touched |  |
<!-- end -->

## IRAP

After [the papers of the program](https://www.cyber.gov.au/irap) of August 2026. The program does not number what it asks for, so these numbers are ours.

<!-- points: irap -->
58 points: 11 held by the product, 10 to be set, 37 to be done by you, 0 not touched.

| Point | In our words | List | Rules |
| --- | --- | --- | --- |
| Plan.1 | You have chosen an assessor whom ASD has endorsed, with a clearance as high as the system needs | To be done by you |  |
| Plan.2 | The assessor has nothing to gain from the result, and has said so in writing | To be done by you |  |
| Plan.3 | It is agreed which edition of the ISM holds: the newest one when the assessment begins | To be done by you |  |
| Plan.4 | It is agreed up to which class the system is assessed | To be done by you | The system is allowed for the highest class in it |
| Plan.5 | Somebody of your people answers questions and can show everything to the assessor | Held by the product | An auditor reads and changes nothing |
| Plan.6 | No assessment is older than 24 months when an office relies on it | To be done by you |  |
| Boundary.1 | It is written down what the system is for and who owns it | Held by the product | There is a list of agents, models and systems |
| Boundary.2 | A drawing shows every part of the system and every line between them | To be done by you |  |
| Boundary.3 | What is left out of the assessment is named, with the reason | To be done by you |  |
| Boundary.4 | It is known in which places and countries data lies | To be done by you | You know in which country the data lies |
| Boundary.5 | What the system takes over from others is named, with their own reports | To be done by you | You know what your suppliers promise |
| Boundary.6 | It is known which kinds of data the system holds, and up to which class | To be set | Each class of information has its own rules; The system is allowed for the highest class in it |
| Boundary.7 | For each control it is clear whether you or the provider does it | To be done by you |  |
| Boundary.8 | Development, tests and real use are shown apart | Held by the product | Tests never touch real work |
| Papers.1 | The security plan of the system, with an annex that lists every control | To be done by you |  |
| Papers.2 | The risks, how grave each is, and what you do about it | To be done by you |  |
| Papers.3 | The architecture, with pictures of the network and of the ways of data | To be done by you |  |
| Papers.4 | The plan for incidents, and the proof that it was tried | To be done by you | There is a plan for an incident |
| Papers.5 | The plan for changes, with some changes as examples | Held by the product | Every change of a setting is recorded; Every change is tested and approved |
| Papers.6 | The plan for watching the system all the time | To be done by you | Somebody reads the alerts |
| Papers.7 | The reports of earlier assessments | To be done by you |  |
| Papers.8 | The plan of what is repaired, by whom, and by when | To be done by you |  |
| Papers.9 | Your own rules for security | To be done by you |  |
| Papers.10 | The steps for everyday work, such as making an account or restoring a copy | To be done by you |  |
| Papers.11 | The plans of your tests, and what came out | Held by the product | Every change is tested and approved |
| Papers.12 | The plan for an emergency, and the proof that a copy was restored | To be done by you | A restore was tried this quarter |
| Papers.13 | What the system has to do and what it must never do | To be done by you |  |
| Papers.14 | How the system is built and set | Held by the product | Every change of a setting is recorded |
| Papers.15 | How software is developed, looked at by a second person, and signed | Held by the product | A second person says yes; Only signed versions run |
| Papers.16 | The table of all controls with the state of each | To be done by you |  |
| Papers.17 | What whoever uses the system has to do for its safety | To be done by you |  |
| Controls.1 | Everybody has an account and a role of their own, and no more rights than needed | Held by the product | Everybody has a name of their own; Every role has somebody who gave it; An agent can do only what its package says |
| Controls.2 | People sign in with a second factor | To be done by you | Everybody needs a second factor to sign in |
| Controls.3 | Rights of administrators are few, looked at again, and apart from those of auditors | To be set | Nobody is the only administrator; Whoever checks does not also act; Somebody looks at all roles twice a year |
| Controls.4 | Keys and passwords are kept safe and are changed | To be set | Passwords and keys are encrypted; The key that encrypts is changed; Passwords of systems are changed |
| Controls.5 | Everything is noted, nobody can change it, and it stays long enough | To be set | Everything is recorded; Nobody changes the record unseen; The record stays long enough; The record goes to your own log system |
| Controls.6 | Somebody hears when something is wrong | To be set | Somebody is told when something is wrong |
| Controls.7 | Weak spots are found and repaired in time | To be done by you | The newest version is installed |
| Controls.8 | Somebody has tried to break in, and you have the report | To be done by you |  |
| Controls.9 | The data of one customer or office is apart from that of all others | Held by the product | Only people with a role get in |
| Controls.10 | Data is encrypted where it lies and on its way | To be set | Every line is encrypted |
| Controls.11 | Copies of the records lie where nobody can change them | To be set | The signed lists are copied elsewhere |
| Controls.12 | You know what your suppliers do for security, and that software is really theirs | Held by the product | Only signed versions run; You know what your suppliers promise |
| Controls.13 | People were checked before they got access | To be done by you |  |
| Controls.14 | What comes in is scanned, and what goes out is noted | To be set | Everything is recorded; A scanner looks at every file |
| Controls.15 | Data is destroyed when its time is over | To be set | People are deleted when they ask; Nothing is kept for ever |
| Controls.16 | What AI may do is limited, and a person agrees before anything of great effect | To be set | An agent can do only what its package says; A second person says yes; Orders in a text do nothing; There is a limit for what agents use |
| Controls.17 | It is known who of a provider can see your data, and when | To be done by you |  |
| Controls.18 | The incidents of the last time are written down, with what you have learned | Held by the product | A person can stop it; There is a plan for an incident |
| Controls.19 | Each control has one of the seven states of ASD, with a reason in writing | To be done by you |  |
| Controls.20 | It is said of each proof how good it is, from excellent to poor | To be done by you |  |
| Report.1 | The report has the form that ASD asks for | To be done by you |  |
| Report.2 | The report names what is strong and what is weak | To be done by you |  |
| Report.3 | The report lists the controls that do not work, that another one replaces, and that nobody could see | To be done by you |  |
| Report.4 | The report says what whoever uses the system has to do | To be done by you |  |
| Report.5 | You decide by risk what you do about each finding | To be done by you |  |
| Report.6 | Somebody with the right for it allows the system to be used, with the report in hand | To be done by you |  |
| Report.7 | ASD can look at how good the assessment was, and you keep everything for that | To be done by you |  |
<!-- end -->
