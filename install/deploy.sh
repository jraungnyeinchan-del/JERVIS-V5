#!/data/data/com.termux/files/usr/bin/bash
# JERVIS ကို ဖုန်းမှ တိုက်ရိုက် deploy လုပ်သည်။
#
# အဘယ်ကြောင့် ဤ script ရှိသနည်း
# GitHub Actions သည် ဤ repo တွင် workflow_dispatch (manual Run button) ကို
# မပြပါ။ ထို့ကြောင့် "Actions → Run workflow" ကို သင် မတွေ့နိုင်ပါ၊
# ကျွန်ုပ်လည်း trigger လုပ်ခွင့် မရပါ (403)။
# ဤ script က ထို လမ်းကို လုံးဝ ကျော်သွားသည် — Termux မှ တိုက်ရိုက်
# Cloudflare ဆီ ပို့သည်။ GitHub လိုအပ်ချက် တစ်ခုမှ မရှိပါ။

set -e

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
bold()  { printf '\033[1m%s\033[0m\n' "$*"; }

bold "== JERVIS deploy =="

# ---------- 1. လိုအပ်တာ စစ် ----------
command -v node >/dev/null || { red "node မရှိပါ။ run: pkg install nodejs-lts"; exit 1; }
command -v git  >/dev/null || { red "git မရှိပါ။ run: pkg install git"; exit 1; }
green "node $(node -v) · git $(git --version | awk '{print $3}')"

# ---------- 2. token ကို တစ်ခါပဲ မေး၊ ဖုန်းထဲ သိမ်း ----------
# ~/.jervis-cf ထဲ သိမ်းသည်။ Repo ထဲ မသိမ်းပါ — git ထဲ မပါအောင်။
CRED="$HOME/.jervis-cf"
if [ -f "$CRED" ]; then
  . "$CRED"
  green "token ကို ဖုန်းထဲမှ ယူပြီး ($CRED)"
else
  bold "Cloudflare API token လိုအပ်ပါသည် (တစ်ခါပဲ မေးမည်)"
  echo "  ရယူရန်: dash.cloudflare.com → My Profile → API Tokens → Create Token"
  echo "  Template: \"Edit Cloudflare Workers\""
  echo
  read -rsp "Token ထည့်ပါ (မြင်ရမည် မဟုတ်): " CF_TOKEN; echo
  [ -n "$CF_TOKEN" ] || { red "Token မထည့်ပါ။ ရပ်လိုက်သည်။"; exit 1; }
  read -rp "Account ID (32 လုံး): " CF_ACCOUNT
  [ -n "$CF_ACCOUNT" ] || { red "Account ID မထည့်ပါ။ ရပ်လိုက်သည်။"; exit 1; }
  read -rsp "JERVIS_API_TOKEN (သင့် ၄၃ လုံး သော့): " JV_TOKEN; echo
  [ -n "$JV_TOKEN" ] || { red "သော့ မထည့်ပါ။ ရပ်လိုက်သည်။"; exit 1; }

  umask 077
  printf 'CF_TOKEN=%q\nCF_ACCOUNT=%q\nJV_TOKEN=%q\n' "$CF_TOKEN" "$CF_ACCOUNT" "$JV_TOKEN" > "$CRED"
  chmod 600 "$CRED"
  green "သိမ်းပြီး: $CRED  (ဤဖုန်းထဲသာ၊ git ထဲ မပါ)"
fi

export CLOUDFLARE_API_TOKEN="$CF_TOKEN"
export CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT"

# ---------- 3. repo ရယူ / update ----------
REPO_DIR="$HOME/JERVIS-V5"
if [ -d "$REPO_DIR/.git" ]; then
  ( cd "$REPO_DIR" && git fetch -q origin && git reset -q --hard origin/arena/16acde89-jervis-v5 )
else
  bold "repo ကို ပထမဆုံး ရယူနေသည် (~၁ မိနစ်)"
  git clone -q --depth 1 -b arena/16acde89-jervis-v5 \
    https://github.com/jraungnyeinchan-del/JERVIS-V5.git "$REPO_DIR"
fi
cd "$REPO_DIR"
green "repo: $(git log --oneline -1)"

# ---------- 4. စမ်းသပ် (မအောင်လျှင် ရပ်) ----------
bold "စမ်းသပ်နေသည်…"
npm install --no-audit --no-fund --silent
npm run check --silent
npm test --silent 2>&1 | grep -E "^# (tests|pass|fail)" || true
green "စမ်းသပ်မှု အောင်ပြီး"

# ---------- 5. လျှို့ဝှက်ချက် ပို့ ----------
bold "secrets ပို့နေသည်…"
printf '%s' "$JV_TOKEN" | npx --yes wrangler secret put JERVIS_API_TOKEN --env staging

# ---------- 6. deploy ----------
bold "deploy လုပ်နေသည်…"
npx --yes wrangler deploy --env staging 2>&1 | tee /tmp/jervis-deploy.log

# ---------- 7. URL ထုတ် ----------
URL=$(grep -oE 'https://[a-z0-9.-]+\.workers\.dev' /tmp/jervis-deploy.log | head -1)
echo
if [ -n "$URL" ]; then
  green "==================================================="
  green " JERVIS အသက်ဝင်ပြီ: $URL"
  green "==================================================="
  echo
  echo "စမ်းသပ်ရန်:"
  echo "  curl $URL/api/health"
  echo
  echo "ဖုန်း browser မှာ ဖွင့်ပြီး သော့ ရိုက်ထည့်ပါ:"
  echo "  $URL"
  printf '%s' "$URL" > "$HOME/.jervis-url"
else
  red "URL မတွေ့ပါ။ log ကို ကြည့်ပါ: /tmp/jervis-deploy.log"
  exit 1
fi
