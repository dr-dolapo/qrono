# /pricing: the plans, as on the in-app Billing page (canvas design 6), with the headline.
# Prices match the plans table (PRD 11.1). If they change there, change them here too.
_TICK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
def _list(lead, items):
    out = f'<li class="lead">{lead}</li>' if lead else ""
    for text, hint in items:
        label = f'<span class="hint" title="{hint}">{text}</span>' if hint else f"<span>{text}</span>"
        out += f"<li>{_TICK}{label}</li>"
    return f'<ul class="feats">{out}</ul>'
def _card(key, name, who, monthly, annual, limit, items, lead=None):
    return f'''<div class="plan" data-plan="{key}" data-limit="{limit}">
      <div class="plan-head"><h2>{name} <span class="badge" hidden>Right for <span data-people></span> people</span></h2><p>{who}</p></div>
      <div><p class="amount"><span data-monthly="{monthly}" data-yearly="{round(annual / 12)}">₦{monthly:,}</span> <small>a month</small></p>
      <p class="billed" data-monthly="Billed monthly" data-yearly="₦{annual:,} billed yearly">Billed monthly</p></div>
      <div class="cta"><a class="plan-btn" href="{APP}/signup">Choose {name}</a><span>Up to {limit} people</span></div>
      {_list(lead, items)}
    </div>'''
_starter = _card("starter", "Starter", "For a small planning team", 4500, 49850, 4, [
    ("Events and programs", None), ("Approval before every event", None), ("Live controls and the live screen", None),
    ("Team chat and broadcasts", None), ("iPhone and Android app", None),
    ("Guests on programs are free", "People on your programs who aren't on the team don't count")])
_standard = _card("standard", "Standard", "For a full ministry team", 10000, 110400, 12,
    [("Room for 12 people: Admins, Planners and Members", None)], "Everything in Starter, plus")
_enterprise = f'''<div class="plan" data-plan="enterprise">
      <div class="plan-head"><h2>Enterprise</h2><p>For denominations with many parishes</p></div>
      <div><p class="amount">Custom</p><p class="billed">Yearly, per campus</p></div>
      <div class="cta"><a class="plan-btn" href="mailto:support@qrono.co.uk?subject=Qrono%20Enterprise">Talk to us</a><span>20 campuses or more</span></div>
      {_list("Everything in Standard, plus", [("A team for every campus, 20 people each", None), ("Set up for you by our team", None), ("One yearly invoice for every campus", None)])[:-5]}<li>{_TICK}<span>Head office overview <span class="soon">Soon</span></span></li></ul>
    </div>'''
page("pricing/index.html", "Pricing · Qrono",
     "Qrono plans for churches: Starter for up to 4 people, Standard for up to 12, and Enterprise for denominations. 7 days free.",
f'''
<link rel="stylesheet" href="/pricing.css">
<section class="pricing" aria-labelledby="pricing-title">
  <div class="wrap">
    <div class="pricing-top">
      <h1 id="pricing-title">Run every service on time.</h1>
      <p>Every plan has programs, approvals, live controls, the live screen and the app. Plans differ by how many people are on your team.</p>
      <div class="counter">
        <span id="counter-label">How many people plan and run your events?</span>
        <div class="counter-controls">
          <button type="button" data-step="-1" aria-label="Fewer people">−</button>
          <output id="people" aria-labelledby="counter-label" aria-live="polite">9</output>
          <button type="button" data-step="1" aria-label="More people">+</button>
        </div>
      </div>
      <div class="switch" role="radiogroup" aria-label="Billing period">
        <label class="on"><input type="radio" name="cycle" value="monthly" checked>Monthly</label>
        <label><input type="radio" name="cycle" value="yearly">Yearly</label>
      </div>
      <p class="save"><b>Save 8%</b> with a yearly plan</p>
    </div>
    <div class="plans">
      {_starter}
      {_standard}
      {_enterprise}
    </div>
    <p class="gap" hidden>Standard holds 12 people and Enterprise starts at 20 campuses. A single church with <span data-people></span> people needs a plan in between: <a href="mailto:support@qrono.co.uk?subject=Qrono%20for%20a%20bigger%20team">talk to us</a>.</p>
    <p class="trial">New here? Every team starts with <a href="{APP}/signup">7 days free</a>, no card needed.</p>
  </div>
</section>
<script src="/pricing.js" defer></script>
''')
