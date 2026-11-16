import { expect, test } from 'bun:test';
import { AskFollowupQuestionSchema } from '../tool-defs';
import { handleAskFollowupQuestion } from './questions';
import type { SessionToolContext } from '../context';

test('legacy and canonical approval fields both reach the waiting question UI', async () => {
  for (const flags of [{approval:true}, {_approval:true}, {approval:false,_approval:true}, {approval:null,_approval:true}]) {
    const args = AskFollowupQuestionSchema.parse({question:'Commit?',follow_up:[{text:'Wait',mode:null}],...flags});
    let seen: unknown;
    const ctx = {askUser: async (question: unknown) => {seen=question;return {action:'answer',text:'Wait'};}} as SessionToolContext;
    await handleAskFollowupQuestion(ctx,args);
    expect(seen).toMatchObject({approval:true});
  }
});

test('ordinary questions remain ordinary and non-boolean aliases are rejected', async () => {
  const base={question:'Which folder?',follow_up:[{text:'Current',mode:null}],approval:false};
  expect(AskFollowupQuestionSchema.safeParse({...base,_approval:'true'}).success).toBe(false);
  let seen: any;
  await handleAskFollowupQuestion({askUser:async(q:any)=>{seen=q;return {action:'answer',text:'Current'};}} as SessionToolContext,base);
  expect(seen.approval).toBeUndefined();
  for (const flags of [{}, {approval:null}, {_approval:false}, {_approval:null}]) {
    const args = AskFollowupQuestionSchema.parse({question:'Which folder?',follow_up:[{text:'Current',mode:null}],...flags});
    await handleAskFollowupQuestion({askUser:async(q:any)=>{seen=q;return {action:'answer',text:'Current'};}} as SessionToolContext,args);
    expect(seen.approval).toBeUndefined();
  }
});
