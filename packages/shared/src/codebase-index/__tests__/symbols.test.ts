/**
 * What the index calls a definition, language by language: by these names a search finds a routine, and a file is cut at them.
 * Written for #1123: a telephony system of 1,575 Erlang files was found by its words only.
 */
import { describe, expect, test } from 'bun:test'
import { FILE_TYPES } from '../file-types.ts'
import { extractSymbols, hasSymbolRules } from '../symbols.ts'

const symbols = (path: string, text: string) => extractSymbols(path, text.split('\n')).map(s => `${s.kind} ${s.name} ${s.line}`)

describe('extractSymbols', () => {
  test('Erlang: a function once, however many clauses it has, with records, macros, types and callbacks', () => {
    expect(symbols('src/call_queue.erl', [
      '%% start_link(Nothing) in a comment',
      '-module(call_queue).',
      '-behaviour(gen_server).',
      '-export([start_link/1, init/1]).',
      '-record(state, {calls = [] :: list()}).',
      '-define(MAX_WAIT(X), X * 60).',
      '-type caller() :: binary().',
      '-callback on_answer(caller()) -> ok.',
      '-spec start_link(atom()) -> {ok, pid()}.',
      'start_link(Name) ->',
      '    gen_server:start_link({local, Name}, ?MODULE, [], []).',
      'init([]) ->',
      '    {ok, #state{}};',
      'init(Args) when is_list(Args) ->',
      '    load(Args).',
      "'handle event'(E) -> E.",
      'load(Args) -> Args.',
      'init(Late, Second) -> {Late, Second}.',
    ].join('\n'))).toEqual([
      'module call_queue 2', 'record state 5', 'macro MAX_WAIT 6', 'type caller 7', 'interface on_answer 8',
      'function start_link 10', 'function init 12', "function 'handle event' 16", 'function load 17', 'function init 18',
    ])
  })

  test('Elixir, Lua, Perl, PowerShell and Solidity', () => {
    expect(symbols('lib/bill.ex', 'defmodule Shop.Bill do\n  @doc "x"\n  def total(nil), do: 0\n  def total(b), do: b.sum\n  defp round!(x), do: x\nend')).toEqual([
      'module Shop.Bill 1', 'function total 3', 'function round! 5',
    ])
    expect(symbols('dialplan.lua', 'local function route(n)\nend\nfunction Call.bridge(x) end\nCall.hangup = function() end\nlocal n = 1')).toEqual([
      'function route 1', 'function bridge 3', 'function hangup 4',
    ])
    expect(symbols('lib/Bill.pm', 'package Shop::Bill;\nsub total {\n}\nmy $sub = 1;')).toEqual(['module Shop::Bill 1', 'function total 2'])
    expect(symbols('ops/deploy.ps1', 'Function Start-Deploy {\n}\nclass Target {\n}\n$function = 1')).toEqual(['function Start-Deploy 1', 'class Target 3'])
    expect(symbols('Token.sol', 'contract Token is Base {\n  event Paid(uint a);\n  function transfer(address to) public {}\n}')).toEqual(['class Token 1', 'function Paid 2', 'function transfer 3'])
  })

  test('ASN.1: the messages of a standard, its numbers, and the values of a MIB', () => {
    expect(symbols('asn1/s1ap.asn1', [
      'S1AP-PDU-Contents {',
      'S1AP-PDU DEFINITIONS AUTOMATIC TAGS ::=',
      'BEGIN',
      'InitialUEMessage ::= SEQUENCE {',
      '\tprotocolIEs\t\tProtocolIE-Container { {InitialUEMessage-IEs} },',
      '}',
      'InitialUEMessage-IEs S1AP-PROTOCOL-IES ::= {',
      'id-initialUEMessage\t\tProcedureCode ::= 12',
      '-- Comment ::= nothing',
      'maxnoofE-RABs INTEGER ::= 256',
    ].join('\n'))).toEqual(['module S1AP-PDU 2', 'type InitialUEMessage 4', 'type InitialUEMessage-IEs 7', 'variable id-initialUEMessage 8', 'variable maxnoofE-RABs 10'])
    // the heads of 3GPP's modules stand on lines of their own
    expect(symbols('asn1/ngap.asn1', 'NGAP-PDU-Descriptions  {\nitu-t (0) }\nDEFINITIONS AUTOMATIC TAGS ::=\nBEGIN')).toEqual([])
    expect(symbols('calls.mib', 'activeCalls OBJECT-TYPE\n    SYNTAX Gauge32\n    ::= { calls 1 }')).toEqual(['variable activeCalls 1'])
  })

  test('Bazel and Terraform: what a build makes and what an environment has', () => {
    expect(symbols('mme/BUILD.bazel', 'load("//x:y.bzl", "z")\ncc_library(\n    name = "mme_app",\n    srcs = ["a.c"],\n)\npy_binary(name = "x")')).toEqual(['module mme_app 3'])
    expect(symbols('bazel/deps.bzl', 'def gateway_deps(name):\n    pass')).toEqual(['function gateway_deps 1'])
    expect(symbols('main.tf', 'resource "aws_db_instance" "billing" {\n}\nvariable "region" {}')).toEqual(['type billing 1', 'variable region 3'])
  })

  /** Read as text on purpose: found by their words, cut every 60 lines. Take a language off this list with its rules. */
  const BY_WORDS_ONLY = [
    'F#', 'R', 'Julia', 'Clojure', 'Elm', 'Haskell', 'OCaml', 'Zig', 'Nim', 'V or Verilog', 'Windows batch', 'Drools', 'BPMN', 'DMN', 'SSIS', 'SSRS', 'SAS',
    'Jupyter', 'Erlang application', 'IBM i binder language',
  ]
  test('every language of programs that the index reads is read by its definitions, or is named here', () => {
    const without = FILE_TYPES.filter(t => t.index && t.group === 'source' && t.extensions.concat(t.endings ?? []).some(e => !hasSymbolRules(`a/b.${e}`))).map(t => t.language)
    expect(without.sort()).toEqual([...BY_WORDS_ONLY].sort())
  })
})
