import { describe, expect, it } from 'bun:test'
import { YES_NO_LANGUAGES, plainWords, yesNoPhrases, yesOrNo } from '../yes-no'

const SAID: Record<string, { yes: string[]; no: string[]; unclear: string[] }> = {
  en: {
    yes: ['Yes.', 'Yes, please.', 'yes yes', 'Yeah, do it.', 'Okay, go ahead.', 'Sure, thanks!', 'Yes. Go ahead, please.', ' YES '],
    no: ['No.', 'No, thanks.', 'Don’t do it.', 'No no no', 'Stop.', 'Okay, never mind.', 'not now, please'],
    unclear: [
      'Yes?', 'Yes, but only the new ones.', 'I think so.', 'Okay.', 'Maybe.', 'Yes no', 'No, yes', 'Well…', 'Yes...', 'Yes I guess', 'Not sure', 'Yes, delete it.', 'Yesterday', 'Please.', '', '   ', 'Yes, and also the old ones',
      'He said yes', 'Yes if the tests pass', 'Why?', 'the yes button', 'Right?', 'uh huh', 'Would you say yes', 'Yes please do not',
    ],
  },
  de: {
    yes: ['Ja.', 'Ja, bitte.', 'Ja gerne!', 'Na klar, mach das.', 'Okay, leg los.', 'Ja, natürlich.', 'Natu\u0308rlich', 'Auf jeden Fall', 'Okay, macht das.'],
    no: ['Nein.', 'Nein, danke.', 'Lieber nicht.', 'Nö', 'Mach das nicht.', 'Auf keinen Fall!', 'Bitte nicht.', 'Stopp', 'Liebe nicht.'],
    unclear: ['Ja?', 'Ja, aber nur die neuen.', 'Ich glaube ja.', 'Okay.', 'Genau.', 'Jein', 'Ja nein', 'Vielleicht', 'Ja, lösch das.', 'Jahr', 'Na ja', 'Eher ja', 'Ja, wenn die Tests durchlaufen', 'Ja ne'],
  },
  fr: { yes: ['Oui.', 'Oui, s’il te plaît.', 'Vas-y !', 'Bien sûr, merci.'], no: ['Non.', 'Non merci.', 'Surtout pas !', 'Laisse tomber.'], unclear: ['Oui ?', 'D’accord.', 'Oui, mais pas maintenant.', 'Je crois que oui', 'Peut-être'] },
  es: { yes: ['Sí.', 'Si, por favor', 'Claro que sí.', 'Hazlo, gracias.'], no: ['No.', 'Mejor no, gracias.', 'Todavía no.'], unclear: ['¿Sí?', 'Vale.', 'Sí, pero solo los nuevos', 'Creo que sí', 'si acaso'] },
  it: { yes: ['Sì.', 'Certo, grazie.', 'Sì, fallo.'], no: ['No.', 'Meglio di no.', 'Non farlo!'], unclear: ['Sì?', 'Va bene.', 'Sì, ma solo i nuovi', 'Forse'] },
  pt: { yes: ['Sim.', 'Sim, por favor.', 'Pode fazer.', 'Claro que sim, obrigada'], no: ['Não.', 'Agora não.', 'Melhor não, obrigado.'], unclear: ['Sim?', 'Tá bom.', 'Sim, mas só os novos', 'Acho que sim'] },
  ja: { yes: ['はい。', 'はい、お願いします。', 'もちろんです', 'ええ、進めてください'], no: ['いいえ。', 'やめてください。', 'まだです'], unclear: ['はい？', 'うん', 'そうですね', 'はい、でも新しいものだけ', 'たぶん', '了解です'] },
  ko: { yes: ['네.', '네, 부탁해요.', '예, 진행해 주세요.'], no: ['아니요.', '하지 마세요.', '아직이요'], unclear: ['네?', '좋아요.', '네, 하지만 새 것만', '아마도'] },
  zh: { yes: ['是的。', '好的，谢谢。', '可以，开始吧', '没问题'], no: ['不。', '不用了，谢谢。', '先不要', '取消'], unclear: ['好吧', '对吧', '好不好', '可以吗', '可以？', '好，但是只要新的', '也许', '是不是', '不好的'] },
  hi: { yes: ['हाँ।', 'जी हाँ, कर दीजिए', 'हां जी धन्यवाद', 'बिल्कुल'], no: ['नहीं।', 'जी नहीं, धन्यवाद', 'अभी नहीं', 'मत करो'], unclear: ['हाँ?', 'जी', 'ठीक है', 'शायद', 'हाँ, लेकिन सिर्फ नए'] },
}

describe('a clear yes', () => {
  for (const [language, said] of Object.entries(SAID)) {
    for (const wanted of ['yes', 'no', 'unclear'] as const) {
      it(`${language}: ${wanted}`, () => {
        for (const text of said[wanted]) expect([text, yesOrNo(text, [language])]).toEqual([text, wanted])
      })
    }
  }

  it('is known in every language that says so', () => {
    expect(Object.keys(SAID).sort()).toEqual([...YES_NO_LANGUAGES])
  })

  it('counts in no language that is not known, and is taken in more than one that is spoken here', () => {
    expect(yesOrNo('Tak.', ['pl'])).toBe('unclear')
    expect(yesOrNo('Yes', ['pl', null, undefined])).toBe('unclear')
    expect(yesOrNo('Yes', [])).toBe('unclear')
    expect(yesOrNo('Yes, bitte', ['de', 'en'])).toBe('yes')
    expect(yesOrNo('はい', ['en', 'ja'])).toBe('yes')
    // Heard as another language: of no use to somebody who speaks German with an app in German
    expect(yesOrNo('Sí', ['de'])).toBe('unclear')
  })

  it('is never a no in another language, nor the other way round', () => {
    const everyYes = YES_NO_LANGUAGES.flatMap((language) => yesNoPhrases(language).yes)
    for (const phrase of everyYes) expect([phrase, yesOrNo(phrase, YES_NO_LANGUAGES)]).toEqual([phrase, 'yes'])
    const everyNo = YES_NO_LANGUAGES.flatMap((language) => yesNoPhrases(language).no)
    for (const phrase of everyNo) expect([phrase, yesOrNo(phrase, YES_NO_LANGUAGES)]).toEqual([phrase, 'no'])
  })

  it('no phrase beside a yes is a yes by itself', () => {
    for (const language of YES_NO_LANGUAGES) for (const phrase of yesNoPhrases(language).beside) expect([language, phrase, yesOrNo(phrase, [language])]).toEqual([language, phrase, 'unclear'])
  })

  it('takes no time for a long text', () => {
    const started = performance.now()
    expect(yesOrNo('yes '.repeat(50_000), ['en'])).toBe('unclear')
    expect(yesOrNo('はい'.repeat(50_000), ['ja', 'zh'])).toBe('unclear')
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('small letters without accents and signs, with the vowels of Hindi', () => {
    expect(plainWords('  S’il te PLAÎT!! ')).toBe('s il te plait')
    expect(plainWords('ガギ')).toBe('ガギ')
    expect(plainWords('नहीं।')).toBe('नहीं')
  })
})
