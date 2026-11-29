# Mikepattyn.Email

Public .NET library for sending mail through an injected SMTP transport. Contact and invoice mail on the shop API use it. The Zoho secret and the CDK construct stay outside this repository.

## Language

**Email sender**:
`IEmailSender` plus a template renderer. SMTP host, port, and user are caller-supplied.
_Avoid_: Zoho defaults in this library; a Function URL

## Boundaries

- Owns `Mikepattyn.Email` and `Mikepattyn.Email.Tests`.
- The CDK construct is `EmailLambdaConstruct` in `infra/cdk/Pattynologies.CDK.Public`.
- Does not own Contact or invoice templates. Those live with the shop API.
