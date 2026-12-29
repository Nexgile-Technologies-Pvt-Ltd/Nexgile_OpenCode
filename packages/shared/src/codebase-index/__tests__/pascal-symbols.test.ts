/**
 * Pascal and Delphi: which routines, types and constants a unit defines, the queries in its forms, and the pieces that a
 * file of such code is sorted by.
 */
import { describe, expect, test } from 'bun:test'
import { codeFileOf, codePieces, isCodeToSort } from '../code-pieces.ts'
import { partEnd, withoutNotes } from '../pascal-symbols.ts'
import { extractSymbols } from '../symbols.ts'

const said = (path: string, text: string) => extractSymbols(path, text.split('\n')).map((s) => `${s.line} ${s.kind} ${s.of ? `${s.of}.` : ''}${s.name}`)
const pieces = (path: string, text: string) => codePieces(path, text).map((p) => `${p.from}-${p.to} ${p.kind} ${p.name} ${p.codeLines}`)

const UNIT = `unit uLease;

{ Leases of graves.
  procedure NotHere; begin }

interface

uses
  SysUtils, uDb;

type
  TKind = (gkFull, gkUrn);
  TLease = class;
  TLeaseClass = class of TLease;
  ERefused = class(Exception);
  TRow = packed record
    Years: Integer;
    case Boolean of
      True: (A: Integer);
      False: (B: Word);
  end;
  TLease = class(TInterfacedObject, ILease)
  private
    FYears: Integer;
  public
    constructor Create(const Years: Integer);
    function IsOver: Boolean;
    procedure ILease.Show = ShowIt;
  end;

const
  NOTICE_MONTHS = 6;
  Names: array[0..1] of string = ('begin',
    'end');

function LeaseEnd(Start: TDateTime): TDateTime;

implementation

const
  REST_YEARS = 20;

// The lease ends on the day before.
function LeaseEnd(Start: TDateTime): TDateTime;
var
  Years: Integer;

  function OfKind(Kind: TKind): Integer;
  const
    LOCAL = 1;
  begin
    case Kind of
      gkFull: Result := 30;
    else
      Result := 15; { end }
    end;
  end;

begin
  if Start = 0 then raise Exception.Create('begin of ''what''');
  Result := IncYear(Start, OfKind(gkFull));
end;

constructor TLease.Create(const Years: Integer);
begin
  inherited Create;
  Run(procedure(Sender: TObject)
    begin
      FYears := Years;
    end);
end;

class function TLease.IsOver: Boolean;
begin
  try
    Result := False;
  finally
  end;
end;

initialization
  RegisterClass(TLease);
end.
`

describe('a unit of Pascal', () => {
  test('its types, its constants and each routine where it is written out', () => {
    expect(said('src/uLease.pas', UNIT)).toEqual([
      '1 module uLease',
      '12 enum TKind',
      '14 type TLeaseClass',
      '15 class ERefused',
      '16 type TRow',
      '22 class TLease',
      '32 variable NOTICE_MONTHS',
      '33 variable Names',
      '41 variable REST_YEARS',
      '44 function LeaseEnd',
      '48 function LeaseEnd.OfKind',
      '64 method TLease.Create',
      '73 method TLease.IsOver',
      '81 function initialization',
    ])
  })

  test('the pieces: a routine with the note above it and what stands inside it; comments are no lines of code', () => {
    expect(pieces('src/uLease.pas', UNIT)).toEqual([
      '1-42 declarations uLease.pas 31',
      '43-63 function LeaseEnd 17',
      '64-72 function TLease.Create 8',
      '73-80 function TLease.IsOver 7',
      '81-83 function initialization 3',
    ])
    expect(isCodeToSort('src/uLease.pas')).toBe(true)
    expect(codeFileOf('src/uLease.pas', UNIT)).toEqual({ language: 'Pascal and Delphi', unit: null })
  })

  test('a program: its routines need no second half, and it begins where they end', () => {
    const text = 'program Nightly;\nuses uLease;\nprocedure Remind; forward;\nprocedure Beep(Tone: Word); external \'kernel32.dll\';\nPROCEDURE Remind;\nBEGIN\nEND;\nbegin\n  Remind;\nend.\n'
    expect(said('batch/nightly.dpr', text)).toEqual(['1 module Nightly', '5 function Remind', '8 program Nightly'])
    expect(pieces('batch/nightly.dpr', text)).toEqual(['1-4 declarations nightly.dpr 4', '5-7 function Remind 3', '8-10 function Nightly 3'])
  })

  test('what a directive of the compiler leaves open takes nothing of what comes behind it', () => {
    const twice = 'unit a;\ninterface\nimplementation\n{$IFDEF OLD}\nfunction Fee(A: Integer): Currency;\n{$ELSE}\nfunction Fee(A: Integer; B: Boolean): Currency;\n{$ENDIF}\nbegin\nend;\nprocedure TForm1.Save;\nbegin\n{$IFDEF X}\n  if A then begin\n{$ELSE}\n  begin\n{$ENDIF}\n  end;\nend;\nprocedure Last;\nbegin\nend;\nprocedure TForm1.Load;\nconst\n{$IFDEF X}\n  Rows: array[0..1] of Integer = (\n{$ELSE}\n  Rows: array[0..2] of Integer = (\n{$ENDIF}\n  1, 2);\nbegin\nend;\nprocedure TForm1.Close;\nbegin\nend;\nend.\n'
    const found = said('a.pas', twice)
    expect(found).toContain('11 method TForm1.Save')
    expect(found).toContain('20 function Last')
    expect(found).toContain('23 method TForm1.Load')
    expect(found).toContain('33 method TForm1.Close')
  })

  test('assembler, bytes instead of a body, generic classes and names in other alphabets', () => {
    const text = 'unit a;\ninterface\nimplementation\nfunction Rot(x: Longint): Longint;\ninline($66/\n  $C0);\nprocedure Add; assembler;\nasm\n  mov ax, 1\n@@end:\nend;\nfunction TList<T>.First<K>: T;\nbegin\nend;\nprocedure Prüfe;\nbegin\nend;\nend.'
    expect(said('a.pas', text)).toEqual(['1 module a', '4 function Rot', '7 function Add', '12 method TList.First', '15 function Prüfe'])
  })

  test('a comment goes over lines, and a text is no comment', () => {
    expect(withoutNotes(["a := '{'; (* one", 'two *) b { three } // four', "c := 'it''s'; {"]).map((l) => l.trimEnd())).toEqual(['a :=    ;', '       b', 'c :=        ;'])
    expect(withoutNotes(['abc // d'])[0]).toHaveLength(8)
  })

  test('nothing at all, one word, and a long file: read once, not once for each line', () => {
    expect(said('a.pas', '')).toEqual([])
    expect(said('a.pas', 'end.')).toEqual([])
    const long = `unit a;\ninterface\nimplementation\n${Array.from({ length: 20_000 }, (_, i) => `procedure P${i};\nbegin\n  Run(${i}); { note }\nend;`).join('\n')}\nend.`
    const from = performance.now()
    expect(extractSymbols('a.pas', long.split('\n'))).toHaveLength(20_001)
    expect(performance.now() - from).toBeLessThan(5_000)
  })
})

const FORM = `object dmLease: TdmLease
  OnCreate = DataModuleCreate
  object qryDue: TADOQuery
    Connection = conMain
    SQL.Strings = (
      'select * from lease'
      'where ends < :until and notice = '#39'N'#39)
    object qryDueNo: TIntegerField
      FieldName = 'NO'
    end
  end
  object btnSend: TButton
    Caption = 'Send the letters'
    OnClick = btnSendClick
    Glyph.Data = {
      F6000000424DF600000000000000760000002800000010000000100000000100
      0400000000008000000000000000000000001000000010000000}
  end
  object qryEmpty: TADOQuery
    SQL.Strings = ()
  end
  object qryPay: TQuery
    SQL.Text = 'update lease set paid = 1'
  end
end
`

describe('a form of Delphi', () => {
  test('its parts, the routine of each event, and its queries', () => {
    expect(said('src/dmLease.dfm', FORM)).toEqual([
      '1 control dmLease',
      '2 handler dmLease.DataModuleCreate',
      '3 control dmLease.qryDue',
      '3 dataset dmLease.qryDue',
      '8 control dmLease.qryDueNo',
      '12 control dmLease.btnSend',
      '14 handler btnSend.btnSendClick',
      '19 control dmLease.qryEmpty',
      '22 control dmLease.qryPay',
      '22 dataset dmLease.qryPay',
    ])
    expect(partEnd(FORM.split('\n'), 3)).toBe(11)
  })

  test('only a form with a query is sorted, by its queries', () => {
    expect(isCodeToSort('src/dmLease.dfm')).toBe(true)
    expect(isCodeToSort('src/dmLease.dfm', FORM.split('\n'))).toBe(true)
    expect(isCodeToSort('src/fmAbout.dfm', ['object fmAbout: TfmAbout', "  Caption = 'About'", 'end'])).toBe(false)
    // how the window looks is in no piece: nobody pays for the sorting of a picture written out in numbers
    const picture = `      ${'F6000000424DF600'.repeat(4)}\n`
    expect(pieces('src/dmLease.dfm', FORM.replace("    Glyph.Data = {\n", (at) => at + picture.repeat(2_000)))).toEqual([
      '3-11 function dmLease.qryDue 9',
      '2022-2024 function dmLease.qryPay 3',
    ])
  })
})
