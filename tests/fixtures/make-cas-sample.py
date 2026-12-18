from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib.pdfencrypt import StandardEncryption
enc=StandardEncryption("ABCDE1234F",canPrint=1)
c=canvas.Canvas("cas_sample.pdf",pagesize=A4,encrypt=enc)
y=800
def L(*cols,size=8):
    global y
    x=40
    for t,w in cols:
        c.setFont("Helvetica",size); c.drawString(x,y,t); x+=w
    y-=13
L(("Consolidated Account Statement",300),size=12)
L(("01-Jan-2023 To 30-Nov-2026",300))
L(("Email Id: someone@example.com",300))
y-=10
L(("PPFAS Mutual Fund",300),size=10)
L(("Folio No: 12345678 / 0",200),("PAN: ABCDE1234F",100),("KYC: OK",80))
L(("PP001ZG-Parag Parikh Flexi Cap Fund - Direct Plan Growth - ISIN: INF879O01027(Advisor: DIRECT) Registrar :",470))
L(("CAMS",100))
L(("Opening Unit Balance: 0.000",200))
L(("05-Jan-2023",60),("Purchase - SIP",200),("4,999.75",60),("100.000",60),("49.9975",60),("100.000",60))
L(("05-Jan-2023",60),("*** Stamp Duty ***",200),("0.25",60))
L(("05-Feb-2023",60),("Purchase - SIP",200),("4,999.75",60),("98.040",60),("50.9970",60),("198.040",60))
L(("05-Feb-2023",60),("*** Stamp Duty ***",200),("0.25",60))
L(("10-Mar-2024",60),("Redemption",200),("(2,500.00)",60),("(35.211)",60),("71.0000",60),("162.829",60))
L(("Closing Unit Balance: 162.829",160),("NAV on 28-Nov-2026: INR 88.1234",160),("Total Cost Value: 7,600.00",160),("Market Value on 28-Nov-2026: INR 14,349.13",170))
y-=10
L(("HDFC Mutual Fund",300),size=10)
L(("Folio No: 99887766 / 12",200),("PAN: ABCDE1234F",100))
L(("H123-HDFC Index Fund - NIFTY 50 Plan - Direct Plan - Growth Option - ISIN:",470))
L(("INF179K01WA6(Advisor: DIRECT) Registrar : CAMS",470))
L(("Opening Unit Balance: 50.000",200))
L(("15-Jun-2025",60),("Purchase",200),("10,000.00",60),("45.000",60),("222.2222",60),("95.000",60))
L(("Closing Unit Balance: 95.000",160),("NAV on 28-Nov-2026: INR 250.5000",160))
L(("Total Cost Value: 19,000.00",160),("Market Value on 28-Nov-2026: INR 23,797.50",170))
c.showPage(); c.save()
