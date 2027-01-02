/** What a sentence leaves out, in the languages in which people write their handbooks (#2481). */
import { describe, expect, test } from 'bun:test'
import { leavesOutIn, leavesSomethingOut } from '../left-out.ts'

describe('a sentence that leaves something out', () => {
  test.each([
    ['cancelled', 'All orders without the cancelled ones.'], ['storniert', 'Alle Aufträge ohne stornierte.'], ['Annulé', 'Toutes les commandes, sauf les commandes annulées.'], ['cancelado', 'Todos los pedidos excepto los cancelados.'],
    ['annullato', 'Tutti gli ordini tranne quelli annullati.'], ['cancelado', 'Todos os pedidos exceto os cancelados.'], ['geannuleerd', 'Alle orders behalve geannuleerde.'], ['anulowane', 'Wszystkie zamówienia bez anulowanych.'],
    ['отменён', 'Все заказы, кроме отменённых.'], ['скасовано', 'Усі замовлення, крім скасованих.'], ['stornováno', 'Všechny objednávky kromě stornovaných.'], ['annullerad', 'Alla ordrar utan annullerade.'], ['annulleret', 'Alle ordrer undtagen annulleret.'],
    ['peruttu', 'Kaikki tilaukset ilman peruttuja.'], ['törölt', 'Az összes rendelés a törölt rendelések nélkül.'], ['anulată', 'Toate comenzile fără cele anulate.'], ['ακυρωμένη', 'Όλες οι παραγγελίες εκτός από τις ακυρωμένες.'],
    ['iptal', 'İptal edilen siparişler dışında tüm siparişler.'], ['ملغى', 'كل الطلبات دون الطلبات الملغاة.'], ['לא שולם', 'כל ההזמנות למעט לא שולם.'], ['בוטלה', 'כל ההזמנות, ללא הזמנות שבוטלו.'], ['لغو شده', 'همه سفارش‌ها به جز لغو شده.'],
    ['रद्द', 'रद्द ऑर्डर को छोड़कर सभी ऑर्डर।'], ['取消', '取消を除く受注。'], ['취소', '취소된 주문을 제외한 주문.'], ['已取消', '所有订单，不包括已取消的。'], ['đã hủy', 'Tất cả đơn hàng trừ các đơn đã hủy.'], ['dibatalkan', 'Semua pesanan kecuali yang dibatalkan.'],
  ])('%s: %s', (value, sentence) => {
    expect([leavesOutIn(sentence, value), leavesSomethingOut(sentence)]).toEqual([true, true])
  })
  test.each(['All orders count, the cancelled ones too.', 'Ein Auftrag dauert drei Tage.', 'La commande est annulée.', '주문은 접수된 것입니다.', 'كل الطلبات تحسب.', 'Siparişler teslim edildi.'])('none: %s', (sentence) => {
    expect(leavesSomethingOut(sentence)).toBe(false)
  })
})
