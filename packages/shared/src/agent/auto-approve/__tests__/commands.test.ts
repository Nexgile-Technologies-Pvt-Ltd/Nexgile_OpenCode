import { describe, expect, it } from 'bun:test';

import { containsDangerousSubstitution, getCommandDecision } from '../commands.ts';

describe('containsDangerousSubstitution', () => {
  describe('zsh array assignments (should NOT be flagged)', () => {
    it('should return false for files=(a b c)', () => {
      expect(containsDangerousSubstitution('files=(a b c)')).toBe(false);
    });

    it('should return false for var=(item1 item2)', () => {
      expect(containsDangerousSubstitution('var=(item1 item2)')).toBe(false);
    });

    it('should return false for x=(hello)', () => {
      expect(containsDangerousSubstitution('x=(hello)')).toBe(false);
    });
  });

  describe('zsh process substitution (should be flagged)', () => {
    it('should return true for standalone =(whoami)', () => {
      expect(containsDangerousSubstitution('=(whoami)')).toBe(true);
    });

    it('should return true for =(ls) with leading space', () => {
      expect(containsDangerousSubstitution(' =(ls)')).toBe(true);
    });

    it('should return true for echo =(cat /etc/passwd)', () => {
      expect(containsDangerousSubstitution('echo =(cat /etc/passwd)')).toBe(true);
    });
  });
});

describe('getCommandDecision', () => {
  it('should auto_approve array assignment command with wildcard allowlist', () => {
    const command = 'files=(a.ts b.ts); for f in "${files[@]}"; do echo "$f"; done';
    const result = getCommandDecision(command, ['*']);
    expect(result).toBe('auto_approve');
  });
});

describe('containsDangerousSubstitution — node -e one-liner false positive regression', () => {
  const nodeOneLiner = `node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('prd.json','utf8'));const allowed=new Set(['pending','in-progress','complete','blocked']);const bad=(p.items||[]).filter(i=>!allowed.has(i.status));console.log('meta.status',p.meta?.status);console.log('workstreams', (p.workstreams||[]).length);console.log('items', (p.items||[]).length);console.log('statusCounts', (p.items||[]).reduce((a,i)=>(a[i.status]=(a[i.status]||0)+1,a),{}));console.log('invalidStatuses', bad.length);if(bad.length){console.log(bad.map(i=>i.id+':'+i.status).join('\\\\n'));process.exit(2);} "`;

  it('should NOT flag the complex node -e one-liner as dangerous substitution', () => {
    expect(containsDangerousSubstitution(nodeOneLiner)).toBe(false);
  });
});

describe('containsDangerousSubstitution — arrow function patterns (should NOT be flagged)', () => {
  it('should return false for node -e with simple arrow function', () => {
    expect(containsDangerousSubstitution(`node -e "const a=(b)=>b"`)).toBe(false);
  });

  it('should return false for node -e with spaced arrow function', () => {
    expect(containsDangerousSubstitution(`node -e "const fn = (x) => x * 2"`)).toBe(false);
  });

  it('should return false for node -e with arrow function in method chain', () => {
    expect(containsDangerousSubstitution(`node -e "arr.filter(i=>!set.has(i))"`)).toBe(false);
  });
});

describe('containsDangerousSubstitution — true positives still caught', () => {
  it('should flag dangerous parameter expansion ${var@P}', () => {
    expect(containsDangerousSubstitution('echo "${var@P}"')).toBe(true);
  });

  it('should flag here-string with command substitution <<<$(…)', () => {
    expect(containsDangerousSubstitution('cat <<<$(whoami)')).toBe(true);
  });

  it('should flag indirect variable reference ${!var}', () => {
    expect(containsDangerousSubstitution('echo ${!prefix}')).toBe(true);
  });

  it('should flag zsh process substitution =(…) at start of token', () => {
    expect(containsDangerousSubstitution('echo =(cat /etc/passwd)')).toBe(true);
  });

  it('should flag zsh glob qualifier with code execution', () => {
    expect(containsDangerousSubstitution('ls *(e:whoami:)')).toBe(true);
  });
});

describe('getCommandDecision — integration with dangerous substitution checks', () => {
  const allowedCommands = ['node', 'echo'];

  it('should auto-approve the complex node -e one-liner when node is allowed', () => {
    const nodeOneLiner = `node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('prd.json','utf8'));const allowed=new Set(['pending','in-progress','complete','blocked']);const bad=(p.items||[]).filter(i=>!allowed.has(i.status));console.log('meta.status',p.meta?.status);console.log('workstreams', (p.workstreams||[]).length);console.log('items', (p.items||[]).length);console.log('statusCounts', (p.items||[]).reduce((a,i)=>(a[i.status]=(a[i.status]||0)+1,a),{}));console.log('invalidStatuses', bad.length);if(bad.length){console.log(bad.map(i=>i.id+':'+i.status).join('\\\\n'));process.exit(2);} "`;

    expect(getCommandDecision(nodeOneLiner, allowedCommands)).toBe('auto_approve');
  });

  it('should ask user for echo $(whoami) because subshell whoami is not in the allowlist', () => {
    expect(getCommandDecision('echo $(whoami)', allowedCommands)).toBe('ask_user');
  });

  it('should ask user for dangerous parameter expansion even when command is allowed', () => {
    expect(getCommandDecision('echo "${var@P}"', allowedCommands)).toBe('ask_user');
  });
});

describe('containsDangerousSubstitution — substitution hidden inside quotes or another expansion', () => {
  // Every case here executed a command while this function returned false.
  //
  // They matter more since the permission engine landed: `hardenDangerousShell`
  // is the only thing standing between a `bash: {"*": "allow"}` rule and an
  // arbitrary command substitution, and issue #10's acceptance criteria name
  // `cat <<<$(whoami)` specifically — every miss below is one character away
  // from that.

  it('flags a double-quoted here-string, which bash still substitutes', () => {
    expect(containsDangerousSubstitution('cat <<<"$(whoami)"')).toBe(true);
    expect(containsDangerousSubstitution('cat <<< "$(whoami)"')).toBe(true);
    expect(containsDangerousSubstitution('cat <<<"`whoami`"')).toBe(true);
  });

  it('leaves a SINGLE-quoted here-string alone, because bash executes nothing', () => {
    // The distinction is the whole reason the guard accepts only `"` above:
    // prompting here would be a prompt for literal text.
    expect(containsDangerousSubstitution("cat <<<'$(whoami)'")).toBe(false);
    expect(containsDangerousSubstitution("cat <<<'`whoami`'")).toBe(false);
  });

  it('flags command substitution inside a parameter expansion', () => {
    expect(containsDangerousSubstitution('echo "${x:-$(whoami)}"')).toBe(true);
    expect(containsDangerousSubstitution('echo "${x:=$(whoami)}"')).toBe(true);
    expect(containsDangerousSubstitution('echo "${x:+$(whoami)}"')).toBe(true);
    expect(containsDangerousSubstitution('echo ${x:-`whoami`}')).toBe(true);
  });

  it('flags command substitution inside an arithmetic expansion', () => {
    expect(containsDangerousSubstitution('echo $((arr[$(whoami)]))')).toBe(true);
    expect(containsDangerousSubstitution('echo $((1 + `id -u`))')).toBe(true);
  });

  it('still leaves a plain top-level substitution to the command parser', () => {
    // `parseCommand` splits this into its own command and judges it on its own
    // merits, so flagging it here would prompt twice for one decision.
    expect(containsDangerousSubstitution('echo $(whoami)')).toBe(false);
    expect(containsDangerousSubstitution('echo `whoami`')).toBe(false);
  });

  it('does not flag ordinary variable use', () => {
    expect(containsDangerousSubstitution('echo "$HOME"')).toBe(false);
    expect(containsDangerousSubstitution('echo "${HOME}"')).toBe(false);
    expect(containsDangerousSubstitution('echo "${x:-default}"')).toBe(false);
  });
});
