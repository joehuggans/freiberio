"""Exercise the real interactive command only against a disposable DDEV database."""

import os, pty, select, subprocess, time, uuid
from pathlib import Path

repo = Path(__file__).resolve().parents[2]
database = 'password_qa_' + uuid.uuid4().hex
assert database.startswith('password_qa_') and len(database) == 44
password = 'Fictional-owner-reset-only-2026!'
env_url = 'mysql://db:db@db:3306/' + database
check_path = repo / 'tests' / ('.' + database + '.ts')
cmd = ['ddev', 'exec', 'env', 'DATABASE_URL=' + env_url, 'npm', 'run', 'account:reset-password']

def sql(query):
    result = subprocess.run(['ddev', 'mysql', '-N', '-B', '-e', query], cwd=repo, text=True, capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError('Disposable database operation failed')
    return result.stdout.strip()

def terminal(answers=(), german=False):
    # A pipe should fail the interactive-only guard. Use a pseudo-terminal here
    # so the test also detects password echo and waits for each translated prompt.
    master, slave = pty.openpty()
    process = subprocess.Popen(cmd + (['--', '--lang=de'] if german else []), cwd=repo,
                               stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
    os.close(slave)
    output = b''
    sent = 0
    prompts = ['Neues Kontopasswort: ', 'Kontopasswort bestätigen: '] if german else ['New account password: ', 'Confirm account password: ']
    deadline = time.monotonic() + 40
    try:
        while time.monotonic() < deadline:
            if select.select([master], [], [], .2)[0]:
                try:
                    chunk = os.read(master, 16384)
                except OSError:
                    break
                if not chunk:
                    break
                output += chunk
                if sent < len(answers) and prompts[sent].encode() in output:
                    os.write(master, (answers[sent] + '\n').encode())
                    sent += 1
            elif process.poll() is not None:
                break
        else:
            raise RuntimeError('Interactive reset test timed out')
        process.wait(timeout=5)
        text = output.decode(errors='replace')
        assert password not in text, 'Password was echoed to terminal'
        return process.returncode, text
    finally:
        if process.poll() is None:
            process.kill()
        os.close(master)

try:
    sql('CREATE DATABASE `' + database + '`')
    sql('GRANT ALL PRIVILEGES ON `' + database + '`.* TO \'db\'@\'%\'')
    tables = ['User', 'Account', 'Session', 'Verification', 'Passkey', 'Workspace', 'EncryptedWorkspace']
    for table in tables:
        sql(f'CREATE TABLE `{database}`.`{table}` LIKE `db`.`{table}`')
    refusal = subprocess.run(cmd, cwd=repo, input='', text=True, capture_output=True, timeout=30)
    assert refusal.returncode != 0 and 'interactive terminal' in refusal.stderr
    code, text = terminal()
    assert code != 0 and 'exactly one account' in text, text
    sql(f"INSERT INTO `{database}`.User (id,name,email,emailVerified,updatedAt) VALUES ('fictional-owner','Fictional','fictional-owner@example.test',0,NOW())")
    code, text = terminal()
    assert code != 0 and 'verify the account email first' in text
    sql(f"UPDATE `{database}`.User SET emailVerified=1; INSERT INTO `{database}`.User (id,name,email,emailVerified,updatedAt) VALUES ('fictional-other','Fictional','fictional-other@example.test',1,NOW())")
    code, text = terminal()
    assert code != 0 and 'exactly one account' in text
    sql(f"DELETE FROM `{database}`.User WHERE id='fictional-other'")
    code, text = terminal((password, password + '-mismatch'))
    assert code != 0 and 'do not match' in text
    assert sql(f'SELECT COUNT(*) FROM `{database}`.Account') == '0'
    sql(f"INSERT INTO `{database}`.Session (id,expiresAt,token,updatedAt,userId) VALUES ('fictional-session',DATE_ADD(NOW(),INTERVAL 1 DAY),'fictional-session-token',NOW(),'fictional-owner'); INSERT INTO `{database}`.Verification (id,identifier,value,expiresAt,updatedAt) VALUES ('fictional-link','fictional-token','fictional-owner',DATE_ADD(NOW(),INTERVAL 1 DAY),NOW()); INSERT INTO `{database}`.Workspace (id,ownerId) VALUES ('fictional-workspace','fictional-owner'); INSERT INTO `{database}`.EncryptedWorkspace (workspaceId,revision,keyId,payload,updatedAt) VALUES ('fictional-workspace',1,'fictional-key','fictional-ciphertext-canary',NOW()); INSERT INTO `{database}`.Passkey (id,publicKey,userId,credentialID,counter,deviceType,backedUp) VALUES ('fictional-passkey','fictional-public-key','fictional-owner','fictional-credential',0,'singleDevice',0)")
    code, text = terminal((password, password))
    assert code == 0 and 'Account password reset.' in text
    assert sql(f'SELECT COUNT(*) FROM `{database}`.Account WHERE providerId="credential" AND password IS NOT NULL') == '1'
    assert sql(f'SELECT COUNT(*) FROM `{database}`.Session') == '0'
    assert sql(f'SELECT COUNT(*) FROM `{database}`.Verification') == '0'
    assert sql(f'SELECT payload FROM `{database}`.EncryptedWorkspace') == 'fictional-ciphertext-canary'
    assert sql(f'SELECT COUNT(*) FROM `{database}`.Passkey') == '1'
    # Verify the generated hash with the same implementation used by sign-in.
    check = '''import {db} from "../src/lib/db"; import {verifyPassword} from "better-auth/crypto"; (async()=>{if(!new URL(process.env.DATABASE_URL!).pathname.startsWith("/password_qa_"))throw Error("Disposable database only"); const a=await db.account.findFirstOrThrow(); if(!await verifyPassword({hash:a.password!,password:"Fictional-owner-reset-only-2026!"}))process.exitCode=1; await db.$disconnect();})()'''
    check_path.write_text(check)
    checked = subprocess.run(['ddev','exec','env','DATABASE_URL='+env_url,'npx','tsx',str(check_path.relative_to(repo))], cwd=repo, capture_output=True, timeout=30)
    assert checked.returncode == 0, checked.stderr.decode(errors='replace')
    code, text = terminal((password, password), german=True)
    assert code == 0 and 'Kontopasswort zurückgesetzt.' in text
    assert sql(f'SELECT COUNT(*) FROM `{database}`.Account') == '1', 'Repeated reset updates existing credential'
    print('PASS owner CLI: hidden English/German prompts, password hash verification, sole verified user guard, no piped input, confirmation, revocation and unchanged workspace/passkey canaries.')
finally:
    check_path.unlink(missing_ok=True)
    sql('REVOKE ALL PRIVILEGES ON `' + database + '`.* FROM \'db\'@\'%\'')
    sql('DROP DATABASE IF EXISTS `' + database + '`')
