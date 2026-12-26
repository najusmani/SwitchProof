// ISO 8583 in one file: fields, message types, response codes, and a reader that takes a message apart.
// The public pages use it (decoder, fields and bitmaps, response codes), and tools/site/tables.mjs writes the
// reference tables from it. Nothing here talks to a network. Tests: tests/web/iso8583.test.mjs.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(); else root.ISO8583 = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- fields ----------
  // number | name | format (1987) | in plain words | name and format in 1993 and 2003, where they differ
  // Formats as the standard writes them: n digits, a letters, s signs, b bits, z track data, x+n a C or D and digits;
  // ..19 and ...999 are variable, with a length of two or three digits in front.
  const FIELDS = `
1|Second bitmap|b 64|There when the first bit of the bitmap is on. Announces fields 65 to 128.
2|Card number (PAN)|n ..19|Its length first, then the digits. Often left out when track 2 or the chip data carries the card.
3|Processing code|n 6|Two digits say what to do (01 is a withdrawal), two which account the money leaves, two which it reaches.
4|Transaction amount|n 12|In the currency's smallest unit, without a point: 50.00 USD is 000000005000.
5|Settlement amount|n 12|The amount in the settlement currency (field 50).
6|Cardholder billing amount|n 12|The amount in the cardholder's own currency (field 51).
7|Transmission date and time|n 10|When this message was sent, as MMDDhhmmss. UTC by the standard; many switches use local time.
8|Cardholder billing fee|n 8|A fee, in the cardholder's currency.
9|Settlement conversion rate|n 8|The first digit counts the decimals, the other seven are the rate.
10|Billing conversion rate|n 8|Laid out like field 9.
11|Trace number (STAN)|n 6|Set by the sender and returned unchanged: it ties an answer to its request.
12|Local time|n 6|hhmmss at the terminal.|Local date and time|n 12
13|Local date|n 4|MMDD at the terminal.|Effective date|n 4
14|Expiry date|n 4|YYMM, from the card.
15|Settlement date|n 4|The business day the transaction counts for, as MMDD.|Settlement date|n 6
16|Conversion date|n 4|The day the conversion rate is from, as MMDD.
17|Capture date|n 4|The day the acquirer took the transaction in, as MMDD.
18|Merchant type|n 4|The merchant category code. 6011 is a cash machine.
19|Acquirer's country|n 3|ISO 3166 number: 840 is the United States.
20|Card number's country|n 3|Goes with card numbers that are only unique within a country.
21|Forwarder's country|n 3|The country of the institution in field 33.
22|Point of service entry mode|n 3|How the card was read, then whether a PIN can be typed: 051 is chip, with PIN.|Point of service data code|an 12
23|Card sequence number|n 3|Tells two cards with the same number apart.
24|Network international identifier|n 3|The network a terminal's message is meant for.|Function code|n 3
25|Point of service condition|n 2|The situation at the till. 00 is a normal one.|Message reason code|n 4
26|PIN capture code|n 2|The longest PIN the terminal can take.|Card acceptor business code|n 4
27|Approval code length|n 1|How long an approval code the acquirer can handle.
28|Transaction fee|x+n 8|C or D, then the amount.|Reconciliation date|n 6
29|Settlement fee|x+n 8|C or D, then the amount.|Reconciliation indicator|n 3
30|Processing fee|x+n 8|C or D, then the amount.|Original amounts|n 24
31|Settlement processing fee|x+n 8|C or D, then the amount.|Acquirer reference data|ans ..99
32|Acquirer identification|n ..11|The institution that took the transaction in.
33|Forwarder identification|n ..11|The institution that passed it on, when that isn't the acquirer.
34|Extended card number|ns ..28|For card numbers that begin with 59.
35|Track 2|z ..37|Card number, a separator, expiry date and service code. Never to be kept after the answer.
36|Track 3|z ...104|Rarely used. Never to be kept after the answer.
37|Retrieval reference number (RRN)|an 12|The reference that follows a transaction through every system and log.
38|Approval code|an 6|Given by the issuer when it approves.
39|Response code|an 2|The outcome. 00 is approved.|Action code|n 3
40|Service restriction code|an 3|Where and how the card may be used.|Service code|n 3
41|Terminal|ans 8|The ATM or POS terminal's identification.
42|Merchant|ans 15|The merchant's identification at the acquirer.
43|Merchant name and place|ans 40|Name or address, city, state and country, each in fixed columns.|Merchant name and place|ans ..99
44|Additional response data|an ..25|Extra detail in an answer, such as which field was wrong.|Additional response data|ans ..99
45|Track 1|an ..76|Card number, name and expiry date. Never to be kept after the answer.
46|Additional data, ISO|an ...999|Reserved by the standard.|Fees|ans ...204
47|Additional data, national|an ...999|Agreed within a country.
48|Additional data, private|an ...999|Agreed between the two ends. Every network fills it differently.
49|Transaction currency|an 3|ISO 4217 number: 840 is USD.
50|Settlement currency|an 3|ISO 4217 number.
51|Cardholder billing currency|an 3|ISO 4217 number.
52|PIN block|b 64|The PIN, encrypted under a key that both ends hold. Never in the clear.
53|Security control information|n 16|Which PIN block format and which key were used.|Security control information|b ..48
54|Additional amounts|an ...120|Balances in an answer. Twenty characters each: account, kind, currency, C or D, amount.
55|Chip data (EMV)|ans ...999|Tags from the chip, such as the cryptogram in 9F26.|Chip data (EMV)|b ...255
56|Reserved, ISO|ans ...999|Not used by the 1987 standard.|Original data elements|n ..35
57|Reserved, national|ans ...999|Agreed within a country.|Authorization life cycle code|n 3
58|Reserved, national|ans ...999|Agreed within a country.|Authorizing agent institution|n ..11
59|Reserved, national|ans ...999|Agreed within a country.|Transport data|ans ...999
60|Reserved, private|ans ...999|Agreed between the two ends. Some lists count it as national.
61|Reserved, private|ans ...999|Agreed between the two ends.
62|Reserved, private|ans ...999|Agreed between the two ends.
63|Reserved, private|ans ...999|Agreed between the two ends.
64|Message authentication code (MAC)|b 64|Shows that nobody changed the message. Here when there is no second bitmap.
65|Third bitmap indicator|b 1|Hardly ever used.|Reserved, ISO|b 64
66|Settlement code|n 1|1 in balance, 2 out of balance, 3 error.|Original fees|ans ...204
67|Extended payment code|n 2|The number of instalments.
68|Receiver's country|n 3|ISO 3166 number.
69|Settlement institution's country|n 3|ISO 3166 number.
70|Network management code|n 3|What an 0800 is for: 001 sign on, 002 sign off, 301 echo.|Authorizing agent's country|n 3
71|Message number|n 4|Counts messages within a session or file.|Message number|n 8
72|Last message number|n 4|The number the count should end on.|Data record|ans ...999
73|Action date|n 6|YYMMDD.
74|Credits, number|n 10|In end-of-day totals.
75|Credits reversed, number|n 10|In end-of-day totals.
76|Debits, number|n 10|In end-of-day totals.
77|Debits reversed, number|n 10|In end-of-day totals.
78|Transfers, number|n 10|In end-of-day totals.
79|Transfers reversed, number|n 10|In end-of-day totals.
80|Inquiries, number|n 10|In end-of-day totals.
81|Authorizations, number|n 10|In end-of-day totals.
82|Credits, processing fees|n 12|In end-of-day totals.|Inquiries reversed, number|n 10
83|Credits, transaction fees|n 12|In end-of-day totals.|Payments, number|n 10
84|Debits, processing fees|n 12|In end-of-day totals.|Payments reversed, number|n 10
85|Debits, transaction fees|n 12|In end-of-day totals.|Fee collections, number|n 10
86|Credits, amount|n 16|In end-of-day totals.
87|Credits reversed, amount|n 16|In end-of-day totals.
88|Debits, amount|n 16|In end-of-day totals.
89|Debits reversed, amount|n 16|In end-of-day totals.
90|Original data elements|n 42|In a reversal: the first message's type, trace number, date and time, acquirer and forwarder.|Authorizations reversed, number|n 10
91|File update code|an 1|1 add, 2 change, 3 delete, 4 replace, 5 inquiry.|Destination's country|n 3
92|File security code|an 2|Who may update the file.|Originator's country|n 3
93|Response indicator|an 5|How far a stand-in system may answer.|Destination institution|n ..11
94|Service indicator|an 7|What the sender can do.|Originator institution|n ..11
95|Replacement amounts|an 42|In a partial reversal: what the customer keeps.|Card issuer reference data|ans ..99
96|Message security code|b 64|Proves who sent a file or administrative message.|Key management data|b ...999
97|Net settlement amount|x+n 16|C or D, then the difference between all credits and debits.
98|Payee|ans 25|Who a bill payment goes to.
99|Settlement institution|n ..11|Its identification.|Settlement institution|an ..11
100|Receiver identification|n ..11|The institution the message is meant for.
101|File name|ans ..17|For file updates.
102|From account|ans ..28|The account the money leaves.
103|To account|ans ..28|The account the money reaches.
104|Transaction description|ans ...100|Free text.
105|Reserved, ISO|ans ...999|Not used by the 1987 standard.|Credits charged back, amount|n 16
106|Reserved, ISO|ans ...999|Not used by the 1987 standard.|Debits charged back, amount|n 16
107|Reserved, ISO|ans ...999|Not used by the 1987 standard.|Credits charged back, number|n 10
108|Reserved, ISO|ans ...999|Not used by the 1987 standard.|Debits charged back, number|n 10
109|Reserved, ISO|ans ...999|Not used by the 1987 standard.|Credit fees|ans ..84
110|Reserved, ISO|ans ...999|Not used by the 1987 standard.|Debit fees|ans ..84
111|Reserved, ISO|ans ...999|Not used by the 1987 standard.
112|Reserved, national|ans ...999|Agreed within a country.
113|Reserved, national|ans ...999|Agreed within a country.
114|Reserved, national|ans ...999|Agreed within a country.
115|Reserved, national|ans ...999|Agreed within a country.
116|Reserved, national|ans ...999|Agreed within a country.
117|Reserved, national|ans ...999|Agreed within a country.
118|Reserved, national|ans ...999|Agreed within a country.
119|Reserved, national|ans ...999|Agreed within a country.
120|Reserved, private|ans ...999|Agreed between the two ends.
121|Reserved, private|ans ...999|Agreed between the two ends.
122|Reserved, private|ans ...999|Agreed between the two ends.
123|Reserved, private|ans ...999|Agreed between the two ends.
124|Reserved, private|ans ...999|Agreed between the two ends.
125|Reserved, private|ans ...999|Agreed between the two ends.
126|Reserved, private|ans ...999|Agreed between the two ends.
127|Reserved, private|ans ...999|Agreed between the two ends.
128|Message authentication code (MAC)|b 64|Like field 64, in a message that has fields above 64.`.trim().split('\n').map((l) => {
    const [n, name, format, words, name93, format93] = l.split('|');
    return { n: +n, name, format, words, name93: name93 || name, format93: format93 || format, differs: !!format93 };
  });
  const FIELD = [];
  for (const f of FIELDS) FIELD[f.n] = f;

  /** 'n ..19' -> { a: 'n', digits: 2, max: 19 }; a fixed field has digits 0. Sizes of b fields are in bytes. */
  function shape(format) {
    const [, a, dots, size] = format.match(/^(\S+) (\.*)(\d+)$/);
    const sign = a === 'x+n' ? 1 : 0, bits = a === 'b' && !dots;
    return { a, digits: dots.length, max: bits ? Math.max(1, size / 8) : +size + sign };
  }

  // ---------- message types ----------
  const CLASS = { 1: 'authorization', 2: 'financial', 3: 'file update', 4: 'reversal', 5: 'reconciliation', 6: 'administrative', 7: 'fee collection', 8: 'network management' };
  const EDITION = { 0: 'ISO 8583:1987', 1: 'ISO 8583:1993', 2: 'ISO 8583:2003', 9: 'a private version' };
  const an = (w) => (/^[aeiou]/.test(w) ? 'an ' : 'a ') + w;
  /** '0210' -> what kind of message that is, in words. */
  function messageType(mti) {
    const [v, c, f, o] = mti, k = CLASS[c];
    if (!/^\d{4}$/.test(mti) || !k || !EDITION[v]) return null;
    const what = c === '4' ? 'reversal' : k;
    const name = { 0: `${what} request`, 1: `Answer to ${an(what)} request`, 2: `${what} advice`, 3: `Answer to ${an(what)} advice`, 4: `${what} notification`, 5: `Answer to ${an(what)} notification`, 6: `${what} instruction`, 7: `Answer to ${an(what)} instruction` }[f] || what;
    const again = o === '1' || o === '3' || o === '5' ? ', sent again' : '', from = o === '2' || o === '3' ? ', from the issuer' : '';
    return { name: name[0].toUpperCase() + name.slice(1) + from + again, edition: EDITION[v], kind: k, answer: '1357'.includes(f), advice: f === '2' || f === '3' };
  }

  // ---------- bitmaps ----------
  /** Field numbers -> hex, 16 digits, or 32 when a field above 64 is there. */
  function bitmapOf(numbers) {
    const set = new Set(numbers.filter((n) => n >= 2 && n <= 128)), two = [...set].some((n) => n > 64);
    if (two) set.add(1);
    let hex = '';
    for (let i = 0; i < (two ? 32 : 16); i++) { let v = 0; for (let b = 0; b < 4; b++) v = v * 2 + (set.has(i * 4 + b + 1) ? 1 : 0); hex += v.toString(16).toUpperCase(); }
    return hex;
  }
  /** Hex -> the field numbers it announces (1 left out: it only says that a second bitmap follows). null when it isn't a bitmap. */
  function fieldsOf(hex) {
    const h = hex.replace(/0x/gi, '').replace(/[\s:,;.-]/g, '');
    if (!/^([0-9a-f]{16}|[0-9a-f]{32})$/i.test(h)) return null;
    const out = [];
    [...h].forEach((c, i) => { const v = parseInt(c, 16); for (let b = 0; b < 4; b++) if (v & (8 >> b) && i * 4 + b) out.push(i * 4 + b + 1); });
    return out;
  }

  // ---------- currencies: letters, number, and decimals when they are not 2 (as in web/app.js) ----------
  const CCY = {};
  ('AED784 AFN971 ALL008 AMD051 AOA973 ARS032 AUD036 AWG533 AZN944 BAM977 BBD052 BDT050 BGN975 BHD048:3 BIF108:0 BMD060 BND096 BOB068 BRL986 BSD044 BTN064 BWP072 BYN933 BZD084 CAD124 CDF976 CHF756 CLP152:0 CNY156 COP170 CRC188 CUP192 CVE132 CZK203 DJF262:0 DKK208 DOP214 DZD012 EGP818 ERN232 ETB230 EUR978 FJD242 FKP238 GBP826 GEL981 GHS936 GIP292 GMD270 GNF324:0 GTQ320 GYD328 HKD344 HNL340 HTG332 HUF348 IDR360 ILS376 INR356 IQD368:3 IRR364 ISK352:0 JMD388 JOD400:3 JPY392:0 KES404 KGS417 KHR116 KMF174:0 KPW408 KRW410:0 KWD414:3 KYD136 KZT398 LAK418 LBP422 LKR144 LRD430 LSL426 LYD434:3 MAD504 MDL498 MGA969 MKD807 MMK104 MNT496 MOP446 MRU929 MUR480 MVR462 MWK454 MXN484 MYR458 MZN943 NAD516 NGN566 NIO558 NOK578 NPR524 NZD554 OMR512:3 PAB590 PEN604 PGK598 PHP608 PKR586 PLN985 PYG600:0 QAR634 RON946 RSD941 RUB643 RWF646:0 SAR682 SBD090 SCR690 SDG938 SEK752 SGD702 SHP654 SLE925 SOS706 SRD968 SSP728 STN930 SVC222 SYP760 SZL748 THB764 TJS972 TMT934 TND788:3 TOP776 TRY949 TTD780 TWD901 TZS834 UAH980 UGX800:0 USD840 UYU858 UZS860 VED926 VES928 VND704:0 VUV548:0 WST882 XAF950:0 XCD951 XCG532 XOF952:0 XPF953:0 YER886 ZAR710 ZMW967 ZWG924')
    .split(' ').forEach((e) => { CCY[e.slice(3, 6)] = { letters: e.slice(0, 3), decimals: e[7] ? +e[7] : 2 }; });
  function money(digits, ccy) {
    const c = CCY[ccy], d = c ? c.decimals : 2;
    const s = digits.replace(/^0+(?=\d)/, '').padStart(d + 1, '0'), whole = s.slice(0, s.length - d).replace(/\B(?=(\d{3})+$)/g, ',');
    return whole + (d ? '.' + s.slice(-d) : '') + (c ? ' ' + c.letters : '');
  }

  // ---------- response codes ----------
  // 1987 code | meaning | what to look at when it comes back | the 1993 codes for it
  const CODES = `
00|Approved|Nothing. It went through.|000
01|Call the card issuer|The issuer wants a call first. On a test switch: a block or a flag on the card.|107
02|Call the card issuer, special condition|Like 01, with a reason only the issuer knows.|108
03|Unknown merchant|The merchant number in field 42 isn't set up at the acquirer or the switch.|109
04|Keep the card|The issuer wants the card back, without saying why. Check the card's status.|200
05|Do not honour|No reason given. The issuer's log has it: a limit, a block, a failed check.|100
06|Error|Something failed that has no better code. Look for the RRN in the switch log.|909
07|Keep the card, special condition|Usually a fraud flag on the card.|207
08|Approved, check identity|Approved, if the merchant checks who is paying.|001
09|Still working on it|The same request is being processed. Often a repeat that came too early.|923
10|Approved for part of the amount|Field 4 of the answer has the approved amount. The rest is paid another way.|002
11|Approved, VIP|Treat it as approved.|003
12|Invalid transaction|The switch doesn't know this mix of processing code, message type and account types.|902
13|Invalid amount|Zero, too large, or not a number. Check field 4 and the currency's decimals.|110
14|No such card number|The number fails its check digit, or no card was issued with it.|111
15|No such issuer|The first digits of the card number (the BIN) aren't in the routing table.|908
16|Approved, update track 3|Treat it as approved. Hardly ever used.|004
17|Customer cancelled|The customer pressed Cancel. Mostly seen in reversals.|
18|Customer dispute|The customer disputes the transaction.|
19|Send it again|A temporary problem. Send a new transaction, with a new trace number.|903
20|Invalid answer|The switch got something back it couldn't use.|
21|Nothing was done|Often a reversal for a transaction that was never found.|
22|Suspected malfunction|A terminal or a link misbehaved. Mostly a reason inside reversals.|
23|Fee not accepted|The fee in fields 28 to 31 is above what the issuer allows.|113
24|File updates not supported|The receiver doesn't take file updates.|301
25|Record not found|The original wasn't found. Compare fields 37, 11 and 90 with it.|302, 914
26|Duplicate record, old one replaced|Only in file updates.|303
27|Field error in a file update|Only in file updates.|304
28|File is locked|Only in file updates. Try again later.|305
29|File update failed|Only in file updates.|306
30|Format error|A field is missing, too long, or in the wrong format. Field 44 may name it.|904
31|Bank not supported by the switch|The acquirer or issuer isn't set up at the switch.|905
32|Completed in part|Mostly inside reversals: only part of the cash came out.|
33|Expired card, keep it|The expiry date has passed, and the issuer wants the card back.|201
34|Suspected fraud, keep the card|The issuer's fraud rules fired.|202
35|Call the acquirer, keep the card|The merchant should ring its bank.|203
36|Restricted card, keep it|The card may not be used here.|204
37|Call the acquirer's security, keep the card|A security case at the acquirer.|205
38|Too many wrong PINs, keep the card|The PIN try counter ran out. Reset it on the test card.|206
39|No credit account|Field 3 asks for a credit account, and the card has none.|114
40|Function not supported|The issuer doesn't offer this transaction.|115
41|Lost card, keep it|Reported lost.|208
42|No universal account|Field 3 asks for an account type the card doesn't have.|114
43|Stolen card, keep it|Reported stolen.|209
44|No investment account|Field 3 asks for an account type the card doesn't have.|114
51|Not enough money|The available balance is too low. Holds and minimum balances count, not only the ledger balance.|116
52|No checking account|Field 3 asks for a checking account (20), and the card has none.|114
53|No savings account|Field 3 asks for a savings account (10), and the card has none.|114
54|Expired card|The expiry date has passed, or differs from the issuer's record.|101
55|Wrong PIN|When every card gets it, suspect the PIN key or the PIN block format.|117
56|No card record|The issuer knows the BIN, but not this card.|118
57|Not allowed for this card|The card product doesn't allow this transaction: cash, internet, foreign use.|119
58|Not allowed at this terminal|The terminal or merchant type isn't allowed to do this. Check fields 18, 41 and 42.|120
59|Suspected fraud|The issuer's fraud rules fired.|102, 129
60|Call the acquirer|The merchant should ring its bank.|103
61|Over the withdrawal limit|Over the daily or per-transaction limit. The balance may be fine.|121
62|Restricted card|Blocked by region, by channel or by the issuer.|104
63|Security violation|A MAC, key or message security check failed.|122
64|Wrong original amount|The amount in a completion or reversal doesn't fit the original's.|
65|Too many withdrawals|The number allowed per day or period is used up.|123
66|Call the acquirer's security|A security case at the acquirer.|105
67|Keep the card (cash machine)|The machine must hold on to the card.|
68|The answer came too late|The transaction may still have been posted. Make sure a reversal went out.|911
75|Too many wrong PINs|The PIN try counter ran out. Reset it on the test card.|106
90|End of day in progress|The switch is closing its business day. Try again in a few minutes.|906
91|Issuer or switch not available|The next system is down, signed off or too slow. Check the link and the sign-on.|907, 910, 912
92|No route|Nothing in the routing table fits this card or institution.|908
93|Against the law|The transaction isn't legal. Often used for sanctions and gambling rules.|124
94|Duplicate|These numbers were seen before. Check that each trace number is used once.|913
95|Totals don't match|Only in end-of-day reconciliation.|501, 915
96|System malfunction|The switch or the host failed inside. Look for the RRN in both logs.|909`.trim().split('\n').map((l) => {
    const [code, name, check, c93] = l.split('|');
    return { code, name, check, c93: c93 ? c93.split(', ') : [] };
  });
  const CODE = {};
  for (const c of CODES) { CODE[c.code] = c.name; }
  // 1993 action codes: the ones above by their 1987 twin, and those with no twin of their own.
  Object.assign(CODE, {
    '000': 'Approved', '001': 'Approved, check identity', '002': 'Approved for part of the amount', '003': 'Approved, VIP', '004': 'Approved, update track 3', '005': 'Approved, issuer chose the account', '006': 'Approved for part of the amount, issuer chose the account', '007': 'Approved, update the chip',
    100: 'Do not honour', 101: 'Expired card', 102: 'Suspected fraud', 103: 'Call the acquirer', 104: 'Restricted card', 105: "Call the acquirer's security", 106: 'Too many wrong PINs', 107: 'Call the card issuer', 108: 'Call the card issuer, special condition', 109: 'Unknown merchant',
    110: 'Invalid amount', 111: 'No such card number', 112: 'PIN needed', 113: 'Fee not accepted', 114: 'No account of that type', 115: 'Function not supported', 116: 'Not enough money', 117: 'Wrong PIN', 118: 'No card record', 119: 'Not allowed for this card', 120: 'Not allowed at this terminal',
    121: 'Over the withdrawal limit', 122: 'Security violation', 123: 'Too many withdrawals', 124: 'Against the law', 125: 'Card not active yet', 126: 'Invalid PIN block', 127: 'PIN has the wrong length', 128: 'PIN key out of step', 129: 'Suspected counterfeit card',
    200: 'Do not honour, keep the card', 201: 'Expired card, keep it', 202: 'Suspected fraud, keep the card', 203: 'Call the acquirer, keep the card', 204: 'Restricted card, keep it', 205: "Call the acquirer's security, keep the card", 206: 'Too many wrong PINs, keep the card', 207: 'Special condition, keep the card', 208: 'Lost card, keep it', 209: 'Stolen card, keep it', 210: 'Suspected counterfeit card, keep it',
    300: 'File updated', 301: 'File updates not supported', 302: 'Record not found', 303: 'Duplicate record, old one replaced', 304: 'Field error in a file update', 305: 'File is locked', 306: 'File update failed', 307: 'Format error in a file update', 308: 'Duplicate, new record refused', 309: 'Unknown file', 400: 'Reversal accepted',
    500: 'Reconciled, in balance', 501: 'Reconciled, out of balance', 502: 'Not reconciled, totals given', 503: 'Totals not available', 504: 'Not reconciled, totals given', 600: 'Accepted', 601: 'Original not found', 602: 'Invalid reference number', 603: "Reference and card number don't match", 700: 'Fee accepted', 800: 'Accepted',
    900: 'Advice taken, no liability', 901: 'Advice taken, with liability', 902: 'Invalid transaction', 903: 'Send it again', 904: 'Format error', 905: 'Acquirer not supported by the switch', 906: 'End of day in progress', 907: 'Issuer or switch not available', 908: 'No route', 909: 'System malfunction', 910: 'Issuer signed off', 911: 'Issuer timed out', 912: 'Issuer not available', 913: 'Duplicate', 914: 'Original not found', 915: 'Reconciliation cutover error', 916: 'Wrong MAC', 917: 'MAC key out of step', 918: 'No keys for this link', 919: 'Encryption key out of step', 920: 'Security hardware error, try again', 921: 'Security hardware error', 922: 'Message number out of order', 923: 'Still working on it', 950: 'Against the business arrangement',
  });
  const APPROVED = new Set(['00', '08', '10', '11', '16', '000', '001', '002', '003', '004', '005', '006', '007', '300', '400', '500', '600', '700', '800', '900', '901', '0000']);

  // ---------- values in words ----------
  const DOES = { '00': 'Purchase', '01': 'Cash withdrawal', '02': 'Debit adjustment', '09': 'Purchase with cashback', 17: 'Cash advance', 20: 'Refund', 21: 'Deposit', 22: 'Credit adjustment', 28: 'Top-up', 30: 'Available funds inquiry', 31: 'Balance inquiry', 38: 'Mini statement', 39: 'Mini statement', 40: 'Transfer between accounts', 50: 'Payment', 90: 'PIN change', 92: 'PIN change' };
  const ACCOUNT = { '00': '', 10: 'savings', 20: 'checking', 30: 'credit', 40: 'universal', 50: 'investment', 60: 'stored value' };
  const READ = { '00': 'not given', '01': 'typed by hand', '02': 'magnetic stripe', '03': 'bar code', '04': 'optical', '05': 'chip', '07': 'contactless chip', 79: 'typed by hand', 80: 'magnetic stripe, after the chip failed', 81: 'internet', 82: 'card on file', 90: 'magnetic stripe, whole track', 91: 'contactless, stripe data', 95: 'chip, data not reliable' };
  const PINPAD = { 0: 'PIN pad not known', 1: 'PIN can be typed', 2: 'no PIN pad' };
  const PLACE = { '00': 'normal', '01': 'cardholder not present', '02': 'unattended terminal', '03': 'merchant suspicious', '05': 'card not present', '06': 'pre-authorization', '08': 'mail or phone order', 59: 'internet' };
  const NETWORK = { '001': 'sign on', '002': 'sign off', 101: 'key change', 161: 'new key', 162: 'new key', 201: 'end of day', 202: 'end of day done', 270: 'advices, start', 301: 'echo' };
  const FUNCTION = { 100: 'authorization, exact amount', 101: 'authorization, estimated amount', 200: 'financial request', 201: 'completion, same amount', 202: 'completion, other amount', 400: 'full reversal', 401: 'partial reversal', 500: 'end-of-day totals', 801: 'sign on', 802: 'sign off', 811: 'key change', 831: 'echo' };
  const SHOP = { 6011: 'a cash machine', 6010: 'a bank counter', 5411: 'a supermarket', 5541: 'a fuel station', 5542: 'a fuel pump', 5812: 'a restaurant', 5999: 'a shop', 4900: 'a utility' };
  const BALANCE = { '01': 'ledger balance', '02': 'available balance', '03': 'amount owed', 40: 'cash back', 20: 'remaining this cycle' };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const day = (m, d) => (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${+d} ${MONTHS[m - 1]}` : null);
  const clock = (t) => (/^([01]\d|2[0-3])[0-5]\d([0-5]\d)?$/.test(t) ? t.match(/../g).join(':') : null);

  function words(n, v, all, y93) {
    const t = v.trim();
    if (!t) return '';
    if ([4, 5, 6].includes(n) && /^\d+$/.test(t)) return money(t, (all[n === 4 ? 49 : n + 45] || '').trim());
    if (n === 3 && /^\d{6}$/.test(t)) {
      const from = ACCOUNT[t.slice(2, 4)], to = ACCOUNT[t.slice(4)], w = DOES[t.slice(0, 2)];
      return w ? w + (from ? `, from ${from}` : '') + (to ? `, to ${to}` : '') : '';
    }
    if (n === 7 && /^\d{10}$/.test(t)) { const d = day(t.slice(0, 2), t.slice(2, 4)), c = clock(t.slice(4)); return d && c ? `${d}, ${c}` : ''; }
    if (n === 12 && t.length === 12) { const d = day(t.slice(2, 4), t.slice(4, 6)), c = clock(t.slice(6)); return d && c ? `${d} 20${t.slice(0, 2)}, ${c}` : ''; }
    if (n === 12) return clock(t) || '';
    if ((n === 13 && !y93) || [16, 17].includes(n) || (n === 15 && t.length === 4)) return day(t.slice(0, 2), t.slice(2)) || '';
    if ((n === 15 || n === 28 || n === 73) && t.length === 6) { const d = day(t.slice(2, 4), t.slice(4)); return d ? `${d} 20${t.slice(0, 2)}` : ''; }
    if (n === 14 || (n === 13 && y93)) return +t.slice(2) >= 1 && +t.slice(2) <= 12 ? `${MONTHS[t.slice(2) - 1]} 20${t.slice(0, 2)}` : '';
    if (n === 18) return SHOP[t] ? SHOP[t][0].toUpperCase() + SHOP[t].slice(1) : '';
    if (n === 22 && /^\d{3}$/.test(t)) return [READ[t.slice(0, 2)], PINPAD[t[2]]].filter(Boolean).join(', ');
    if (n === 24 && y93) return FUNCTION[t] || '';
    if (n === 25 && !y93) return PLACE[t] || '';
    if (n === 39) return CODE[t] || CODE[t.replace(/^0(?=\d{3}$)/, '')] || 'Not in the standard: ask the other end';
    if ([49, 50, 51].includes(n)) return CCY[t] ? CCY[t].letters : '';
    if (n === 70 && !y93) return NETWORK[t] || '';
    if (n >= 28 && n <= 31 && /^[CD]\d+$/.test(t)) return `${money(t.slice(1), (all[49] || '').trim())}, ${t[0] === 'D' ? 'debit' : 'credit'}`;
    if (n === 54) {
      const parts = t.match(/.{20}/g) || [];
      return parts.length * 20 === t.length ? parts.map((p) => `${money(p.slice(8), p.slice(4, 7))}${p[7] === 'D' ? ' overdrawn' : ''}, ${BALANCE[p.slice(2, 4)] || 'amount type ' + p.slice(2, 4)}`).join('; ') : '';
    }
    if (n === 90 && /^\d{42}$/.test(t)) return `The original: ${t.slice(0, 4)}, trace ${t.slice(4, 10)}, sent ${t.slice(10, 20)}`;
    if (n === 95 && /^\d{12}/.test(t)) return `The customer keeps ${money(t.slice(0, 12), (all[49] || '').trim())}`;
    return '';
  }

  // ---------- chip data ----------
  const TAGS = { '4F': 'Application identifier', 50: 'Application label', 57: 'Track 2 equivalent data', '5A': 'Card number', '5F20': 'Cardholder name', '5F24': 'Application expiry date', '5F25': 'Application effective date', '5F28': 'Issuer country code', '5F2A': 'Transaction currency code', '5F2D': 'Language preference', '5F34': 'Card sequence number', 71: 'Issuer script 1', 72: 'Issuer script 2', 82: 'Application interchange profile', 84: 'Dedicated file name', '8A': 'Authorisation response code', '8E': 'Cardholder verification methods', 91: 'Issuer authentication data', 95: 'Terminal verification results', '9A': 'Transaction date', '9B': 'Transaction status information', '9C': 'Transaction type', '9F01': 'Acquirer identifier', '9F02': 'Amount, authorised', '9F03': 'Amount, other', '9F06': 'Application identifier (terminal)', '9F07': 'Application usage control', '9F09': 'Application version number', '9F0D': 'Issuer action code, default', '9F0E': 'Issuer action code, denial', '9F0F': 'Issuer action code, online', '9F10': 'Issuer application data', '9F12': 'Application preferred name', '9F15': 'Merchant category code', '9F16': 'Merchant identifier', '9F1A': 'Terminal country code', '9F1C': 'Terminal identification', '9F1E': 'Terminal serial number', '9F21': 'Transaction time', '9F26': 'Application cryptogram', '9F27': 'Cryptogram information data', '9F33': 'Terminal capabilities', '9F34': 'Cardholder verification results', '9F35': 'Terminal type', '9F36': 'Application transaction counter', '9F37': 'Unpredictable number', '9F39': 'Point of service entry mode', '9F40': 'Additional terminal capabilities', '9F41': 'Transaction sequence counter', '9F53': 'Transaction category code', '9F5B': 'Issuer script results', '9F6E': 'Form factor indicator', '9F7C': 'Customer exclusive data' };
  const CARD_TAGS = new Set(['5A', '57', '56', '9F1F', '9F20', '9F6B', '5F20']);
  /** Bytes -> [{ tag, name, value, card }], or null when they aren't tag, length, value all the way. */
  function tags(b) {
    const out = [];
    let i = 0;
    while (i < b.length) {
      if (b[i] === 0) { i++; continue; }                       // padding between tags
      let tag = hexOf(b.subarray(i, i + 1)), first = b[i++];
      if ((first & 31) === 31) { do { if (i >= b.length) return null; tag += hexOf(b.subarray(i, i + 1)); } while (b[i++] & 128); }
      if (i >= b.length) return null;
      let len = b[i++];
      if (len & 128) { const k = len & 127; if (!k || k > 2 || i + k > b.length) return null; len = 0; for (let j = 0; j < k; j++) len = len * 256 + b[i++]; }
      if (i + len > b.length) return null;
      out.push({ tag, name: TAGS[tag] || '', value: hexOf(b.subarray(i, i + len)), card: CARD_TAGS.has(tag) });
      i += len;
    }
    return out.length ? out : null;
  }

  // ---------- bytes ----------
  const hexOf = (b) => Array.from(b, (x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
  const bytesOf = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
  // EBCDIC (code page 037; 500 and 1047 have the same letters, digits and most signs) -> characters
  const E = {};
  (() => {
    const run = (at, s) => [...s].forEach((c, i) => { E[at + i] = c; });
    run(0x40, ' '); run(0x4b, '.<(+|&'); run(0x5a, '!$*);'); run(0x60, '-/'); run(0x6b, ',%_>?'); run(0x79, '`:#@\'="');
    run(0x81, 'abcdefghi'); run(0x91, 'jklmnopqr'); run(0xa1, '~stuvwxyz'); run(0xb0, '^'); run(0xba, '[]');
    run(0xc0, '{ABCDEFGHI'); run(0xd0, '}JKLMNOPQR'); run(0xe0, '\\'); run(0xe2, 'STUVWXYZ'); run(0xf0, '0123456789');
  })();
  const textOf = (b, ebcdic) => Array.from(b, (x) => (ebcdic ? E[x] || '\ufffd' : x >= 32 && x < 127 ? String.fromCharCode(x) : '\ufffd')).join('');

  // ---------- the reader ----------
  // How a switch may write the same message; "read by itself" tries them all and keeps the one that fits.
  const WAYS = { chars: ['ascii', 'ebcdic'], mti: ['text', 'bcd'], bitmap: ['binary', 'hex'], numbers: ['text', 'bcd'], lengths: ['text', 'bcd', 'binary', 'byte'], pad: ['left', 'right'], secret: ['raw', 'hex'] };
  const cross = (o) => Object.entries(o).reduce((a, [k, vs]) => a.flatMap((x) => vs.map((v) => ({ ...x, [k]: v }))), [{}]);

  /** Message type and bitmap at byte `at`, written this way; null when they aren't there. */
  function headAt(b, at, chars, type, map) {
    const eb = chars === 'ebcdic';
    let i = at + (type === 'bcd' ? 2 : 4);
    const mti = type === 'bcd' ? hexOf(b.subarray(at, i)) : textOf(b.subarray(at, i), eb);
    if (!/^[0129][1-8]\d\d$/.test(mti)) return null;
    let bitmap = '';
    for (let half = 0; half < 2; half++) {
      const k = map === 'hex' ? 16 : 8, part = b.subarray(i, i + k), h = map === 'hex' ? textOf(part, eb) : hexOf(part);
      if (part.length < k || !/^[0-9A-F]{16}$/i.test(h)) return null;
      bitmap += h.toUpperCase(); i += k;
      if (!(parseInt(bitmap[0], 16) & 8)) break;
    }
    const present = fieldsOf(bitmap);
    return present.length ? { mti, bitmap, present, next: i } : null;
  }

  /** The fields behind that head, read in one given way. `stopped` says at which field it didn't fit, and why. */
  function readAs(b, head, w) {
    const eb = w.chars === 'ebcdic', y93 = '12'.includes(head.mti[0]), present = head.present;
    const out = { mti: head.mti, bitmap: head.bitmap, present, fields: [], end: head.next, way: w, stopped: null };
    let i = head.next;
    const stop = (n, why) => { out.stopped = { field: n, why }; return out; };
    for (const n of present) {
      const f = FIELD[n], s = { ...shape(y93 ? f.format93 : f.format) };
      if (n === 41 && w.terminal16) s.max = 16;
      if (n === 125 && w.short125) s.digits = 2;
      if (n >= 49 && n <= 51 && w.packedCcy) s.a = 'n';
      const from = i, digits = s.a === 'n' || s.a === 'z', packed = w.numbers === 'bcd' && digits;
      const take = (k) => { const x = b.subarray(i, i + k); i += k; return i > b.length ? null : x; };
      const early = 'the message ends too early';
      let len = s.max;
      if (s.digits) {
        // binary: one byte for a two-digit length and two for a three-digit one; byte: one for both
        const lb = take(w.lengths === 'text' ? s.digits : w.lengths === 'byte' ? 1 : s.digits + 1 >> 1);
        if (!lb) return stop(n, early);
        const lt = w.lengths === 'text' ? textOf(lb, eb) : w.lengths === 'bcd' ? hexOf(lb) : String(lb.length > 1 ? lb[0] * 256 + lb[1] : lb[0]);
        if (!/^\d+$/.test(lt)) return stop(n, 'its length is not a number');
        len = +lt;
        if (len > s.max) return stop(n, `its length is ${len}, and ${s.max} is the most it can have`);
      }
      let v, chip = null;
      const inHex = s.a === 'b' && !s.digits && w.secret === 'hex', raw = take(inHex ? len * 2 : packed ? len + 1 >> 1 : len);
      if (!raw) return stop(n, early);
      if (s.a === 'b') {
        v = inHex ? textOf(raw, eb).toUpperCase() : hexOf(raw);
        if (!/^[0-9A-F]*$/.test(v)) return stop(n, 'it is not hex');
      } else if (packed) {
        const h = hexOf(raw);
        v = len % 2 ? (w.pad === 'left' ? h.slice(1) : h.slice(0, -1)) : h;
        if (len % 2 && w.pad === 'left' && h[0] !== '0') return stop(n, 'its padding is not a zero');
        if (len % 2 && w.pad === 'right' && !'F0'.includes(h[len])) return stop(n, 'its padding is not F or 0');
        if (s.a === 'z') v = v.replace('D', '=');
      } else v = textOf(raw, eb);
      if (s.a === 'n' && !/^\d*$/.test(v)) return stop(n, 'it should be digits');
      if (s.a === 'z' && !/^[0-9=D]*$/.test(v)) return stop(n, 'it is not track data');
      if (s.a === 'x+n' && !/^[CD0-9 ]\d*$/.test(v)) return stop(n, 'it should be C or D, then digits');
      if (n === 55) {
        chip = tags(raw);
        if (chip) v = hexOf(raw); else if (/^([0-9A-F]{2})+$/i.test(v)) chip = tags(bytesOf(v));
      }
      if (!chip && s.a !== 'b' && v.includes('\ufffd')) { if (s.digits) v = hexOf(raw); else return stop(n, 'it has signs that are not text'); }
      out.fields.push({ n, name: y93 ? f.name93 : f.name, format: y93 ? f.format93 : f.format, value: v, bytes: hexOf(b.subarray(from, i)), tags: chip });
      out.end = i;
    }
    return out;
  }

  const checkDigit = (pan) => [...pan].reverse().reduce((t, c, i) => t + (i % 2 ? (c * 2 > 9 ? c * 2 - 9 : c * 2) : +c), 0) % 10 === 0;
  /** What the fields of a reading say for it: dates, codes and currencies that exist are hard to get by chance. */
  function sense(out) {
    const all = {}, y93 = '12'.includes(out.mti[0]);
    out.fields.forEach((f) => { all[f.n] = f.value; });
    let s = 0;
    if (all[2] !== undefined) s += all[2].length > 11 && checkDigit(all[2]) ? 5 : -5;
    for (const n of [3, 7, 12, 13, 14, 39, 49]) if (all[n] !== undefined) { const t = words(n, all[n], all, y93); s += t && !t.startsWith('Not in') ? 4 : /^[0 ]*$/.test(all[n]) ? -1 : -9; }
    for (const n of [37, 38, 41, 42]) if (all[n] !== undefined) s += /^[\x20-\x7e]*$/.test(all[n]) ? 1 : -6;
    if (all[55] !== undefined) s += out.fields.find((f) => f.n === 55).tags ? 4 : -4;
    return s;
  }
  /** A message read to its last byte starts from 100. */
  const score = (out, total) => 100 - (total > out.end ? 30 + Math.min(total - out.end, 40) : 0) + sense(out);

  const FRAMES = [
    ['a 2-byte length', 2, (b) => b[0] * 256 + b[1]], ['a 4-digit length', 4, (b) => +textOf(b.subarray(0, 4)) || +textOf(b.subarray(0, 4), true)],
    ['a packed 2-byte length', 2, (b) => +hexOf(b.subarray(0, 2))], ['a 4-byte length', 4, (b) => b[0] * 16777216 + b[1] * 65536 + b[2] * 256 + b[3]],
  ];
  function sources(text) {
    const out = [], squeezed = text.replace(/0x/gi, '').replace(/[\s:,;.\-|]/g, '');
    if (/^([0-9a-f]{2})+$/i.test(squeezed)) out.push(['hex', bytesOf(squeezed)]);
    const line = text.replace(/^[\r\n]+|[\r\n]+$/g, '');
    if (/^[\x20-\x7e]+$/.test(line)) {
      const bytes = (t) => Uint8Array.from(t, (c) => c.charCodeAt(0));
      out.push(['text', bytes(line)]);
      // spaces somebody put between the fields to read them better; real blanks are tried first
      if (/^\d{4} /.test(line)) out.push(['text', bytes(line.replace(/ /g, '')), 6]);
    }
    return out;
  }

  /**
   * Reads a message pasted as hex or as text. `set` fixes any of WAYS (and skip: bytes to leave out at the start);
   * what isn't set is worked out. Result: { ok, mti, type, bitmap, fields, notes, way } or { ok: false, error, ... }
   * with the fields read before the trouble.
   */
  function read(text, set) {
    set = set || {};
    const fixed = {};
    for (const k of Object.keys(WAYS)) if (set[k]) fixed[k] = [set[k]];
    const src = sources(text || '').filter(([k]) => !set.source || k === set.source);
    if (!(text || '').trim()) return { ok: false, empty: true, error: 'Paste a message first.' };
    if (!src.length) return { ok: false, error: 'This is neither hex nor plain text. Copy the message as hex from the trace, two characters for each byte.' };
    const may = { ...WAYS, ...fixed };
    let best = null, stuck = null;
    const attempt = (b, at, notes, source, handicap) => {
      for (const { chars, mti, bitmap } of cross({ chars: may.chars, mti: may.mti, bitmap: may.bitmap })) {
        const head = headAt(b, at, chars, mti, bitmap);
        if (!head) continue;
        // only the choices that make a difference for the fields this message has
        const has = (...n) => n.some((x) => head.present.includes(x));
        for (const w of cross({ chars: [chars], mti: [mti], bitmap: [bitmap], numbers: may.numbers, lengths: may.lengths, pad: may.pad, secret: has(52, 64, 65, 96, 128) ? may.secret : ['raw'],
          terminal16: has(41) ? [false, true] : [false], short125: has(125) ? [false, true] : [false], packedCcy: has(49, 50, 51) ? [false, true] : [false] })) {
          if (w.numbers === 'text' && (w.packedCcy || (w.pad === 'right' && may.pad.length > 1))) continue;
          const out = readAs(b, head, w);
          if (out.stopped) {
            const got = sense(out) + out.fields.length / 4 - handicap;
            if (!stuck || got > stuck.got) stuck = { got, out, notes, source };
            continue;
          }
          const s = score(out, b.length) - handicap - (w.terminal16 ? 2 : 0) - (w.short125 ? 2 : 0) - (w.packedCcy ? 1 : 0) - (w.pad === 'right' ? 1 : 0) - (w.lengths === 'byte' ? 1 : 0);
          if (!best || s > best.s) best = { s, out, notes, source, total: b.length };
        }
      }
    };
    for (const [source, b, less = 0] of src) {
      if (b.length > 20000) return { ok: false, error: 'That is longer than one message can be.' };
      if (set.skip != null && set.skip !== '') { attempt(b, +set.skip, +set.skip ? [`${set.skip} bytes left out at the start, as you asked`] : [], source, less); continue; }
      const starts = [[0, []]];
      for (const [name, k, f] of FRAMES) if (b.length > k && (f(b) === b.length - k || f(b) === b.length)) starts.push([k, [name]]);
      for (const [at, notes] of [...starts]) {
        if (b[at] === 0x60 || b[at] === 0x68) starts.push([at + 5, [...notes, 'a 5-byte TPDU']]);
        if (/^ISO\d{9}$/.test(textOf(b.subarray(at, at + 12)))) starts.push([at + 12, [...notes, `the header ${textOf(b.subarray(at, at + 12))}`]]);
      }
      for (const [at, notes] of starts) attempt(b, at, notes, source, less);
      if (!best || best.s < 90) for (let at = 1; at < Math.min(40, b.length - 10); at++) if (!starts.some(([x]) => x === at)) attempt(b, at, [`a header of ${at} bytes`], source, 8 + less);
    }
    const finish = (out, notes, source, total) => {
      const y93 = '12'.includes(out.mti[0]), all = {};
      out.fields.forEach((f) => { all[f.n] = f.value; });
      out.fields.forEach((f) => { f.words = words(f.n, f.value, all, y93); });
      return { mti: out.mti, type: messageType(out.mti), bitmap: out.bitmap, present: out.present, fields: out.fields, skipped: notes, source, way: out.way, left: total - out.end, all };
    };
    // Read to the end, or nearly: believed when the values make sense too. What the reader was told is always believed.
    if (best && (Object.keys(fixed).length || best.s >= (best.total === best.out.end ? 40 : 75))) return { ok: true, ...finish(best.out, best.notes, best.source, best.total) };
    if (stuck) {
      const { out, notes, source } = stuck, { field, why } = out.stopped;
      return { ok: false, error: `Field ${field} (${FIELD[field].name}) can't be read: ${why}.`, field, ...finish(out, notes, source, out.end) };
    }
    return { ok: false, error: 'No message type was found: a message starts with four digits such as 0200, after its length header.' };
  }

  // ---------- card data, hidden ----------
  /** 4000001234567899 -> 400000••••••7899 */
  const maskCard = (v) => (v.length < 11 ? '•'.repeat(v.length) : v.slice(0, 6) + '•'.repeat(v.length - 10) + v.slice(-4));
  function shown(f) {
    if (f.n === 2) return maskCard(f.value);
    if (f.n === 35 || f.n === 36 || f.n === 45 || f.n === 34) { const m = f.value.match(/\d{11,19}/); return m ? maskCard(m[0]) + ', the rest hidden' : 'hidden'; }
    if (f.n === 52) return 'PIN block, hidden';
    return f.value;
  }

  return { FIELDS, CODES, CODE, APPROVED, CCY, CLASS, WAYS, shape, messageType, bitmapOf, fieldsOf, tags, read, money, words, shown, maskCard, hexOf, bytesOf };
});
