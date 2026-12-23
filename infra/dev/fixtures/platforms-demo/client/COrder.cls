VERSION 1.0 CLASS
BEGIN
  MultiUse = -1  'True
END
Attribute VB_Name = "COrder"
Attribute VB_Creatable = True
Option Explicit

Private mAmount As Currency

Public Property Get Amount() As Currency
    Amount = mAmount
End Property

Public Function IsUrgent(ByVal DaysLeft As Integer) As Boolean
    IsUrgent = (DaysLeft < 3)
End Function
