# Every point of SOC 2, ISO 27001 and PCI DSS

The [ready sets for standards](rules-for-laws.md#standards) name every point of their standard, also those that have nothing to do with agents. Each one is in
one of four lists:

| List | What it means |
| --- | --- |
| Held by the product | Nexgile holds it for every agent and nobody can switch it off, or the set does it as soon as it is on |
| To be set | A setting, the people or the keys of an area have to be as the rule says. The page of the set names what is different, with a link to it |
| To be done by you | It happens outside of the product. For some of these the set asks a question. For the others you can write down how you do it |
| Not touched | It has nothing to do with what an agent does |

**This helps you to prepare. It is no approval, no certificate and no advice,** and it replaces no auditor. The team of Nexgile OpenCode read the standards on
30 December 2026. No lawyer and no auditor has checked the lists.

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
| CC6.1 | Only the right people and programs get in | To be set | Only people with a role get in; Everybody has a name of their own; Everybody signs in again after some hours; Whoever does nothing signs in again; Passwords and keys are encrypted; The key that encrypts is changed; No password reaches a model |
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
| C1.1 | You know which information is confidential, and protect it | Held by the product | No password reaches a model; No model reads more than it needs |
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
| A.5.17 | Passwords and keys are given out and kept safely | To be set | No password reaches a model; Passwords and keys are encrypted; Passwords of systems are changed |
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
| A.8.12 | Information does not leak | Held by the product | What leaves is looked at; No password reaches a model |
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
| 8.3.2 | Passwords cannot be read, neither stored nor on their way | Held by the product | Passwords and keys are encrypted; No password reaches a model |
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
